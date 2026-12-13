// UWAGA: fixture'y w session.json to ZALOZENIA struktury (nie przyklady z dokumentacji): dokumentacja Autenti
// (https://developers.autenti.com, Stoplight) nie byla dostepna do automatycznego odczytu 2026-12-12.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { beforeAll, describe, expect, it } from 'vitest';
import { ConnectorApiError, OAuth2Client, ReplayTransport, type HttpRequest, type HttpResponse, type HttpTransport, type RecordedExchange } from '@acos/connector-sdk';
import { AutentiConnector, FakeEsignConnector, LocalXadesConnector, connectorManifest, signXadesBes, verifyXadesBes, type EnvelopeRequest } from '../src/index.js';

const dir = dirname(fileURLToPath(import.meta.url));
const session = (): RecordedExchange[] => JSON.parse(readFileSync(join(dir, 'fixtures', 'session.json'), 'utf8')) as RecordedExchange[];

const tokenTransport: HttpTransport = {
  async request(): Promise<HttpResponse> {
    return { status: 200, headers: {}, body: JSON.stringify({ access_token: 'tok-123', expires_in: 3600 }) };
  },
};
const secrets = { get: async (n: string) => Buffer.from(`s-${n}`) };
const oauth = () => new OAuth2Client({ tokenUrl: 'https://auth.example.test/token', clientId: 'cid', secrets, grant: 'client_credentials', transport: tokenTransport });

class Spy implements HttpTransport {
  readonly seen: HttpRequest[] = [];
  constructor(private readonly inner: HttpTransport) {}
  async request(r: HttpRequest): Promise<HttpResponse> {
    this.seen.push(r);
    return this.inner.request(r);
  }
}

const base = (over: Partial<EnvelopeRequest> = {}): EnvelopeRequest => ({
  title: 'Umowa',
  docs: [{ name: 'umowa.pdf', mime: 'application/pdf', bytes: Buffer.from('%PDF-1.4 test') }],
  signers: [{ name: 'Jan Test', email: 'jan@example.test' }],
  idempotencyKey: 'idem-key-0001',
  decisionRef: 'DEC-2026-001',
  approval: { zone: 'critical', approvedBy: 'person-1' },
  ...over,
});

/** GET idzie z nagrań kluczonego po sciezce (sluza do statusow, 429, 404), a POST sekwencyjnie: ReplayTransport kluczu po body, ktore zawiera base64 dokumentu. */
const make = (mode: 'draft' | 'execute' = 'execute', postResponses: HttpResponse[] = []) => {
  const replay = new ReplayTransport(session().filter((e) => e.request.method === 'GET'));
  const posts = [...postResponses, ...session().filter((e) => e.request.method === 'POST' && e.response.status < 400).map((e) => e.response)];
  const seqPost: HttpTransport = { request: async () => posts.length > 0 ? posts.shift()! : { status: 201, headers: {}, body: '{"id":"env-1","status":"sent"}' } };
  const spy = new Spy({
    async request(r: HttpRequest): Promise<HttpResponse> {
      return r.method === 'POST' ? seqPost.request(r) : replay.request(r);
    },
  });
  const c = new AutentiConnector({ transport: spy, oauth: oauth(), mode, gates: { executeAllowed: true }, correlationId: () => 'c1', sleep: async () => {} });
  return { c, spy };
};

describe('Autenti (nagrania, bez sieci)', () => {
  it('jest konektorem out, tryb draft nie wola sieci', async () => {
    const { c, spy } = make('draft');
    const r = await c.createEnvelope(base());
    expect(r.status).toBe('draft');
    expect(spy.seen).toHaveLength(0);
    expect(c.direction).toBe('out');
  });

  it('execute bez bramki executeAllowed jest zablokowany', () => {
    expect(() => new AutentiConnector({ transport: new ReplayTransport([]), oauth: oauth(), mode: 'execute' })).toThrow(/execute/);
  });

  it('execute wymaga decisionRef i akceptacji czlowieka', async () => {
    const { c } = make();
    await expect(c.createEnvelope(base({ decisionRef: undefined }))).rejects.toMatchObject({ actionable: { code: 'FORBIDDEN' } });
    await expect(c.createEnvelope(base({ approval: { zone: 'critical', approvedBy: null } }))).rejects.toMatchObject({ actionable: { code: 'FORBIDDEN' } });
  });

  it('sukces: tworzy, status, pobranie', async () => {
    const { c, spy } = make();
    const r = await c.createEnvelope(base());
    expect(r).toEqual({ id: 'env-1', status: 'sent', reused: false });
    expect(await c.status('env-1')).toBe('completed');
    const files = await c.download('env-1');
    expect(files[0]?.bytes.toString('latin1')).toBe('%PDF');
    expect(spy.seen[0]?.headers?.['x-acos-api-version']).toBeDefined();
    expect(spy.seen[0]?.headers?.['idempotency-key']).toBe('idem-key-0001');
  });

  it('idempotencja: dwa razy to samo = jedno zadanie HTTP', async () => {
    const { c, spy } = make();
    const [a, b] = await Promise.all([c.createEnvelope(base()), c.createEnvelope(base())]);
    expect(a.id).toBe(b.id);
    expect(b.reused).toBe(true);
    expect(spy.seen.filter((r) => r.method === 'POST')).toHaveLength(1);
  });

  it('404 mapuje na NOT_FOUND', async () => {
    const e = await make().c.status('missing').catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect((e as ConnectorApiError).actionable.code).toBe('NOT_FOUND');
  });

  it('429 z Retry-After: ponawia GET i konczy sukcesem', async () => {
    const { c, spy } = make();
    expect(await c.status('limited')).toBe('sent');
    expect(spy.seen.filter((r) => r.path.endsWith('limited'))).toHaveLength(2);
  });

  it('5xx na POST z kluczem idempotencji jest ponawiany', async () => {
    const ex: RecordedExchange[] = [
      { request: { method: 'POST', path: '/v1/documents' }, response: { status: 503, headers: {}, body: '' } },
      ...session().slice(0, 1),
    ];
    // ReplayTransport kluczuje po tresci body, wiec uzyj transportu sekwencyjnego.
    const q = [ex[0]!.response, ex[1]!.response];
    const seq: HttpTransport = { request: async () => q.shift() ?? ex[1]!.response };
    const c = new AutentiConnector({ transport: seq, oauth: oauth(), mode: 'execute', gates: { executeAllowed: true }, sleep: async () => {} });
    expect((await c.createEnvelope(base())).id).toBe('env-1');
  });

  it('odpowiedz niezgodna ze schematem = UNAVAILABLE', async () => {
    const e = await make().c.status('broken').catch((x: unknown) => x);
    expect((e as ConnectorApiError).actionable.code).toBe('UNAVAILABLE');
  });

  it('nagranie nie zawiera sekretow (token tylko w naglowku zadania, nie w tresci)', () => {
    expect(JSON.stringify(session())).not.toMatch(/tok-123|authorization/i);
  });
});

describe('XAdES-BES lokalny', () => {
  let keyPem = '';
  let certPem = '';
  beforeAll(() => {
    const d = mkdtempSync(join(tmpdir(), 'esign-'));
    execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(d, 'k.pem'), '-out', join(d, 'c.pem'), '-days', '2', '-subj', '/CN=Test Signer/O=Test'], { stdio: 'ignore' });
    keyPem = readFileSync(join(d, 'k.pem'), 'utf8');
    certPem = readFileSync(join(d, 'c.pem'), 'utf8');
  });

  const store = () => ({ get: async (n: string) => Buffer.from(n === 'esign:xades:key' ? keyPem : certPem) });
  const input = () => ({ docName: 'umowa.pdf', docBytes: Buffer.from('tresc'), keyPem, certPem, signingTime: '2026-12-12T10:00:00Z', id: 'a1' });

  it('podpis weryfikuje sie, zmiana dokumentu lub podpisu psuje weryfikacje', () => {
    const xml = signXadesBes(input());
    expect(verifyXadesBes(xml, Buffer.from('tresc'))).toEqual({ ok: true });
    expect(verifyXadesBes(xml, Buffer.from('inna')).ok).toBe(false);
    const tampered = xml.replace('2026-12-12T10:00:00Z', '2026-12-13T10:00:00Z');
    expect(verifyXadesBes(tampered, Buffer.from('tresc')).ok).toBe(false);
    const sv = /<ds:SignatureValue>([^<]+)</.exec(xml)![1]!;
    const bad = xml.replace(sv, Buffer.alloc(256, 1).toString('base64'));
    expect(verifyXadesBes(bad, Buffer.from('tresc')).ok).toBe(false);
  });

  it('konektor lokalny: execute podpisuje, idempotencja, draft nie czyta klucza', async () => {
    const c = new LocalXadesConnector({ secrets: store(), mode: 'execute', gates: { executeAllowed: true }, now: () => new Date('2026-12-12T10:00:00.123Z') });
    const r = await c.createEnvelope(base());
    expect(r.status).toBe('completed');
    expect((await c.createEnvelope(base())).reused).toBe(true);
    const [f] = await c.download(r.id);
    expect(verifyXadesBes(f!.bytes.toString('utf8'), base().docs[0]!.bytes)).toEqual({ ok: true });
    expect(f!.bytes.toString('utf8')).not.toContain('PRIVATE KEY');

    let reads = 0;
    const d = new LocalXadesConnector({ secrets: { get: async () => (reads++, Buffer.from('')) }, mode: 'draft' });
    expect((await d.createEnvelope(base({ decisionRef: undefined }))).status).toBe('draft');
    expect(reads).toBe(0);
  });

  it('wejscie z poleceniami w tytule/nazwie nie wplywa na strukture XML (escape)', () => {
    const xml = signXadesBes({ ...input(), docName: 'a"><x/>.pdf' });
    expect(xml).not.toContain('<x/>');
  });
});

describe('atrapa i manifest', () => {
  it('atrapa: idempotencja', async () => {
    const f = new FakeEsignConnector();
    const a = await f.createEnvelope(base());
    expect((await f.createEnvelope(base())).id).toBe(a.id);
    expect(f.envelopes.size).toBe(1);
  });
  it('manifest', () => {
    expect(connectorManifest).toMatchObject({ key: 'esign', flag: 'ACOS_ESIGN_ENABLED', direction: 'out' });
  });
});
