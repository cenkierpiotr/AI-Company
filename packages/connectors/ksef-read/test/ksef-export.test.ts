import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  FakeKsefExportServer,
  KsefApiError,
  KsefApiSource,
  KsefExportRunner,
  SlidingWindowLimiter,
  createExportCrypto,
  createFetchPartDownloader,
  formatIsoUtc,
  planExports,
  unzip,
  zipEntries,
  type FakeExportInvoice,
} from '../src/index.js';

const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const BASE = Date.parse('2026-01-01T00:00:00Z');

function invoices(n: number, stepMs = 3_600_000): FakeExportInvoice[] {
  return Array.from({ length: n }, (_, i) => ({
    ksefNumber: `5260001246-20260101-${String(i).padStart(6, '0')}AB-CD`,
    xml: `<Faktura>${i}</Faktura>`,
    permanentStorageDate: formatIsoUtc(BASE + i * stepMs),
  }));
}

function setup(inv: FakeExportInvoice[], o: ConstructorParameters<typeof FakeKsefExportServer>[2] = {}) {
  const clock = { t: BASE + 365 * 86_400_000 };
  const sleeps: number[] = [];
  const sleep = async (ms: number): Promise<void> => {
    sleeps.push(ms);
    clock.t += ms;
  };
  const server = new FakeKsefExportServer(privateKey, inv, o);
  const api = new KsefApiSource({
    transport: server,
    contextNip: '5260001246',
    ksefToken: 'syntetyczny-token',
    encrypt: () => 'enc',
    now: () => ({ getTime: () => clock.t }) as Date,
    sleep,
  });
  const limiter = new SlidingWindowLimiter({ nowMs: () => clock.t, sleep });
  const runner = new KsefExportRunner({ api, limiter, mfPublic: publicKey, download: server.download, sleep, pollIntervalMs: 10 });
  return { server, runner, sleeps, clock };
}

const range = { from: formatIsoUtc(BASE), to: formatIsoUtc(BASE + 30 * 86_400_000), subjectTypes: ['Subject2' as const] };

describe('plan eksportu', () => {
  it('formatuje ISO UTC bez Date', () => {
    expect(formatIsoUtc(Date.parse('2026-12-02T10:11:12.345Z'))).toBe('2026-12-02T10:11:12.345Z');
    expect(formatIsoUtc(Date.parse('2024-02-29T00:00:00Z'))).toBe('2024-02-29T00:00:00.000Z');
  });
  it('dzieli zakres na okna po max 100 dni, po typach podmiotu', () => {
    const plan = planExports({ from: formatIsoUtc(BASE), to: formatIsoUtc(BASE + 250 * 86_400_000), subjectTypes: ['Subject1', 'Subject2'] });
    expect(plan.tasks).toHaveLength(6);
    expect(plan.tasks[0]).toMatchObject({ subjectType: 'Subject1' });
    expect(plan.tasks[1]).toMatchObject({ subjectType: 'Subject2', from: plan.tasks[0]!.from });
    expect(plan.tasks[2]!.from).toBe(plan.tasks[0]!.to);
    expect(plan.minDurationMs).toBe(0);
  });
  it('szacuje czas przy przekroczeniu 20 zapytan na godzine', () => {
    const plan = planExports({ from: formatIsoUtc(BASE), to: formatIsoUtc(BASE + 3000 * 86_400_000), subjectTypes: ['Subject1'] });
    expect(plan.tasks).toHaveLength(30);
    expect(plan.minDurationMs).toBe(3_600_000);
  });
  it('odrzuca zly zakres', () => {
    expect(() => planExports({ from: range.to, to: range.from, subjectTypes: ['Subject2'] })).toThrow(KsefApiError);
  });
});

describe('limiter', () => {
  it('nie pozwala na wiecej niz 20 zadan eksportu w godzine (okno przesuwne)', async () => {
    let t = 0;
    const l = new SlidingWindowLimiter({ nowMs: () => t, sleep: async (ms) => void (t += ms) });
    const starts: number[] = [];
    for (let i = 0; i < 25; i++) {
      await l.acquire('invoiceExport');
      starts.push(t);
    }
    for (let i = 20; i < 25; i++) expect(starts[i]! - starts[i - 20]!).toBeGreaterThanOrEqual(3_600_000);
    for (let i = 16; i < 25; i++) expect(starts[i]! - starts[i - 16]!).toBeGreaterThanOrEqual(60_000);
  });
  it('429 z Retry-After blokuje grupe', async () => {
    let t = 0;
    const l = new SlidingWindowLimiter({ nowMs: () => t, sleep: async (ms) => void (t += ms) });
    l.block('invoiceExport', 30);
    expect(l.waitMs('invoiceExport')).toBe(30_000);
    expect(l.waitMs('invoiceExportStatus')).toBe(0);
  });
});

describe('eksport paczek na fake serwerze', () => {
  it('pelny przeplyw: POST, status 100->200, pobranie, AES, unzip, metadane', async () => {
    const inv = invoices(12);
    const { server, runner } = setup(inv, { pollsBeforeDone: 2 });
    const res = await runner.run(planExports(range));
    expect(res.exports).toBe(1);
    expect(res.invoices.map((i) => i.ksefNumber).sort()).toEqual(inv.map((i) => i.ksefNumber).sort());
    expect(res.invoices.find((i) => i.ksefNumber === inv[3]!.ksefNumber)!.xml).toBe(inv[3]!.xml);
    expect(res.metadata).toHaveLength(12);
    const post = server.requests.find((r) => r.path === '/invoices/exports')!;
    const body = JSON.parse(post.body!);
    expect(body.encryption.initializationVector).toBeTypeOf('string');
    expect(body.filters.subjectType).toBe('Subject2');
    expect(body.filters.dateRange.restrictToPermanentStorageHwmDate).toBe(true);
    expect(server.requests.filter((r) => r.path.startsWith('/invoices/exports/'))).toHaveLength(3);
  });

  it('skleja wiele czesci paczki', async () => {
    const { server, runner } = setup(invoices(40), { partSize: 600 });
    const res = await runner.run(planExports(range));
    expect(res.invoices).toHaveLength(40);
    expect(server.downloads.length).toBeGreaterThan(2);
  });

  it('kontynuuje ucieta paczke od ostatniej daty i deduplikuje', async () => {
    const { runner } = setup(invoices(25), { maxInvoicesPerPackage: 10 });
    const res = await runner.run(planExports(range));
    expect(res.invoices).toHaveLength(25);
    expect(res.truncatedContinuations).toBeGreaterThanOrEqual(2);
  });

  it('wykryta zmiana bajtu w czesci = blad (skrot SHA-256)', async () => {
    const { runner } = setup(invoices(3), { corruptFirstPart: true });
    await expect(runner.run(planExports(range))).rejects.toThrow(/skrot/);
  });

  it('25 okien nie przekracza 20 zapytan/h: fake egzekwuje limity i nie widzi 429', async () => {
    const clockHolder = { t: BASE + 365 * 86_400_000 };
    const sleeps: number[] = [];
    const sleep = async (ms: number): Promise<void> => {
      sleeps.push(ms);
      clockHolder.t += ms;
    };
    const server = new FakeKsefExportServer(privateKey, invoices(5), { nowMs: () => clockHolder.t });
    const api = new KsefApiSource({
      transport: server,
      contextNip: '5260001246',
      ksefToken: 'syntetyczny-token',
      encrypt: () => 'enc',
      now: () => ({ getTime: () => clockHolder.t }) as Date,
      sleep,
    });
    const limiter = new SlidingWindowLimiter({ nowMs: () => clockHolder.t, sleep });
    const runner = new KsefExportRunner({ api, limiter, mfPublic: publicKey, download: server.download, sleep, pollIntervalMs: 1 });
    const plan = planExports({ from: formatIsoUtc(BASE), to: formatIsoUtc(BASE + 2500 * 86_400_000), subjectTypes: ['Subject2'] });
    expect(plan.tasks).toHaveLength(25);
    const res = await runner.run(plan);
    expect(res.exports).toBe(25);
    expect(sleeps.some((s) => s >= 60_000)).toBe(true);
  });
});

describe('krypto i zip', () => {
  it('klucz szyfrowany RSA-OAEP, IV 16 B, klucz 32 B', () => {
    const c = createExportCrypto(publicKey);
    expect(Buffer.from(c.encryption.initializationVector, 'base64')).toHaveLength(16);
    expect(Buffer.from(c.encryption.encryptedSymmetricKey, 'base64')).toHaveLength(256);
  });
  it('unzip odrzuca zip-slip i za duzy wpis', () => {
    expect(() => unzip(zipEntries([{ name: '../x.xml', data: Buffer.from('a') }]))).toThrow(/nazwa/);
    expect(() => unzip(zipEntries([{ name: 'a.xml', data: Buffer.alloc(100) }]), { maxEntries: 5, maxTotalBytes: 1000, maxEntryBytes: 50 })).toThrow(/limit/);
  });
  it('unzip czyta store i deflate', () => {
    for (const store of [true, false]) {
      const out = unzip(zipEntries([{ name: 'a.xml', data: Buffer.from('<a/>') }], store));
      expect(out[0]!.data.toString()).toBe('<a/>');
    }
  });
});

describe('createFetchPartDownloader (regresja I-05)', () => {
  const mk = (body: Uint8Array, headers: Record<string, string> = {}) => (async () => new Response(body, { status: 200, headers })) as unknown as typeof fetch;
  it('przerywa strumien przekraczajacy limit i odrzuca zadeklarowany nadmiar', async () => {
    const big = new Uint8Array(100);
    await expect(createFetchPartDownloader(mk(big), 50)('https://x/p', 'GET')).rejects.toThrow('limit');
    await expect(createFetchPartDownloader(mk(new Uint8Array(1), { 'content-length': '999' }), 50)('https://x/p', 'GET')).rejects.toThrow('limit');
    expect((await createFetchPartDownloader(mk(new Uint8Array(10)), 50)('https://x/p', 'GET')).length).toBe(10);
    await expect(createFetchPartDownloader(mk(big), 50)('http://x/p', 'GET')).rejects.toThrow('https');
  });
});

describe('allowlista hostow czesci paczki (I-05 #8)', () => {
  const ok = (async () => new Response(new Uint8Array(3), { status: 200 })) as unknown as typeof fetch;
  it('odrzuca host spoza listy, przepuszcza dokladny i wildcard', async () => {
    const d = createFetchPartDownloader(ok, 50, 1000, ['*.mf.gov.pl', 'pakiety.example.pl']);
    await expect(d('https://evil.example.com/p', 'GET')).rejects.toThrow('allowlisty');
    await expect(d('https://mf.gov.pl.evil.com/p', 'GET')).rejects.toThrow('allowlisty');
    await expect(d('https://mf.gov.pl/p', 'GET')).rejects.toThrow('allowlisty');
    expect((await d('https://api.mf.gov.pl/p', 'GET')).length).toBe(3);
    expect((await d('https://pakiety.example.pl/p', 'GET')).length).toBe(3);
  });
  it('bez listy zachowuje dotychczasowe zachowanie', async () => {
    expect((await createFetchPartDownloader(ok, 50)('https://x.example/p', 'GET')).length).toBe(3);
  });
});
