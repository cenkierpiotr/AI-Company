import { describe, expect, it } from 'vitest';
import {
  ErpAdapterError, ManualClock, MemoryKeyStore, RateLimiter, RateLimiterRegistry, DEFAULT_RATE_LIMITS, backoffDelayMs, createErpAdapter, externalKey,
  isRetryableError, rateLimitedFetch, runImport, seededRandom, withRetry,
  type FetchLike, type GoodsReceipt, type ImportSink, type PurchaseOrder, type ErpProviderId,
} from '../src/index.js';

type Handler = (url: URL, n: number) => { status: number; body: unknown } | 'throw';
// Fake serwer HTTP: licznik wywolan, skryptowane odpowiedzi (429, 500, blad sieci).
function fakeServer(handler: Handler): { fetch: FetchLike; urls: string[]; times: number[] } {
  const urls: string[] = [];
  const times: number[] = [];
  const fetch: FetchLike = (url) => {
    urls.push(url);
    const r = handler(new URL(url), urls.length);
    if (r === 'throw') return Promise.reject(new TypeError('network'));
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
  };
  return { fetch, urls, times };
}

const costPage = (u: URL): unknown[] =>
  u.pathname === '/invoices.json'
    ? u.searchParams.get('page') === '1'
      ? [
          { number: 'FZ 1', issue_date: '2026-11-03', currency: 'PLN', positions: [{ code: 'A', quantity: '1', price_net: '1.00' }] },
          { number: 'FZ 2', issue_date: '2026-11-04', currency: 'PLN', positions: [{ code: 'B', quantity: '2', price_net: '2.00' }] },
        ]
      : []
    : u.searchParams.get('page') === '1'
      ? [{ number: 'PZ 1', issue_date: '2026-11-05', oid: 'FZ 1', warehouse_actions: [{ product_code: 'A', quantity: '1' }] }]
      : [];

class MemSink implements ImportSink {
  pos: PurchaseOrder[] = [];
  grs: GoodsReceipt[] = [];
  failOn = new Set<string>();
  savePurchaseOrder(po: PurchaseOrder): Promise<void> {
    if (this.failOn.has(po.poNumber)) return Promise.reject(new Error('db down'));
    this.pos.push(po);
    return Promise.resolve();
  }
  saveGoodsReceipt(gr: GoodsReceipt): Promise<void> {
    this.grs.push(gr);
    return Promise.resolve();
  }
}

function setup(handler: Handler, provider: ErpProviderId = 'fakturownia') {
  const clock = new ManualClock(1_000_000);
  const random = seededRandom(7);
  const server = fakeServer(handler);
  const limiter = new RateLimiterRegistry(clock).for(provider);
  const adapter = createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(server.fetch, limiter) });
  const store = new MemoryKeyStore();
  const sink = new MemSink();
  return { clock, random, server, adapter, store, sink, deps: { provider, adapter, store, sink, clock, random } };
}

describe('retry: backoff z jitterem', () => {
  it('full jitter w [0, cap], cap rosnie wykladniczo i jest ucinany', () => {
    const p = { maxAttempts: 9, baseDelayMs: 100, maxDelayMs: 1000 };
    expect(backoffDelayMs(1, p, () => 0.999)).toBe(99);
    expect(backoffDelayMs(3, p, () => 0.5)).toBe(200);
    expect(backoffDelayMs(8, p, () => 0.999)).toBe(999);
    expect(backoffDelayMs(2, p, () => 0)).toBe(0);
  });
  it('klasyfikacja bledow', () => {
    expect(isRetryableError(new ErpAdapterError('x', 429))).toBe(true);
    expect(isRetryableError(new ErpAdapterError('x', 503))).toBe(true);
    expect(isRetryableError(new ErpAdapterError('x', 0))).toBe(true);
    expect(isRetryableError(new ErpAdapterError('x', 401))).toBe(false);
    expect(isRetryableError(new ErpAdapterError('x'))).toBe(false);
    expect(isRetryableError(new Error('x'))).toBe(false);
  });
  it('powtarza do skutku, opoznienia z wstrzyknietego zegara', async () => {
    const clock = new ManualClock();
    let n = 0;
    const r = await withRetry(() => (++n < 3 ? Promise.reject(new ErpAdapterError('x', 503)) : Promise.resolve('ok')), { clock, random: () => 0.5, policy: { maxAttempts: 5, baseDelayMs: 100, maxDelayMs: 10000 } });
    expect(r).toEqual({ value: 'ok', attempts: 3 });
    expect(clock.sleeps).toEqual([50, 100]);
  });
  it('nie powtarza 401, a po wyczerpaniu rzuca z liczba prob', async () => {
    const clock = new ManualClock();
    let n = 0;
    await expect(withRetry(() => { n++; return Promise.reject(new ErpAdapterError('x', 401)); }, { clock, random: () => 0 })).rejects.toMatchObject({ attempts: 1 });
    expect(n).toBe(1);
    await expect(withRetry(() => Promise.reject(new ErpAdapterError('x', 500)), { clock, random: () => 0, policy: { maxAttempts: 3, baseDelayMs: 1, maxDelayMs: 1 } })).rejects.toMatchObject({ attempts: 3, status: 500 });
  });
});

describe('limity zapytan per dostawca', () => {
  it('okno przesuwne czeka na zegarze, nie przekracza limitu', async () => {
    const clock = new ManualClock(0);
    const l = new RateLimiter({ requests: 2, windowMs: 1000 }, clock);
    await l.acquire();
    await l.acquire();
    expect(clock.sleeps).toEqual([]);
    await l.acquire();
    expect(clock.sleeps).toEqual([1000]);
    expect(clock.now()).toBe(1000);
  });
  it('kazdy z czterech dostawcow ma wlasny limit i wlasny limiter', () => {
    const clock = new ManualClock();
    const reg = new RateLimiterRegistry(clock);
    for (const p of ['fakturownia', 'wfirma', 'infakt', 'ifirma'] as const) {
      expect(DEFAULT_RATE_LIMITS[p].requests).toBeGreaterThan(0);
      expect(reg.for(p)).toBe(reg.for(p));
    }
    expect(reg.for('wfirma')).not.toBe(reg.for('infakt'));
  });
  it('fetch przez limiter: kazda strona i ponowienie liczy sie do limitu', async () => {
    const clock = new ManualClock(0);
    const reg = new RateLimiterRegistry(clock, { fakturownia: { requests: 2, windowMs: 1000 } });
    const s = fakeServer((u) => ({ status: 200, body: costPage(u) }));
    const adapter = createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: rateLimitedFetch(s.fetch, reg.for('fakturownia')) });
    await adapter.listPurchaseOrders('2026-11-01'); // 2 strony
    expect(clock.sleeps).toEqual([]);
    await adapter.listGoodsReceipts('2026-11-01'); // kolejne 2 zapytania: trzeba odczekac okno
    expect(clock.sleeps).toEqual([1000]);
  });
});

describe('import end-to-end (fake serwer Fakturowni)', () => {
  it('szczesliwa sciezka, potem ponowny import = same duplikaty', async () => {
    const t = setup((u) => ({ status: 200, body: costPage(u) }));
    const r1 = await runImport(t.deps, '2026-11-01');
    expect(r1).toMatchObject({ status: 'ok', imported: { purchaseOrders: 2, goodsReceipts: 1 }, duplicates: 0, failures: [], retries: 0 });
    expect(t.store.keys.has(externalKey('fakturownia', 'purchase_order', 'FZ_1'))).toBe(true);
    const r2 = await runImport(t.deps, '2026-11-01');
    expect(r2).toMatchObject({ status: 'ok', imported: { purchaseOrders: 0, goodsReceipts: 0 }, duplicates: 3 });
    expect(t.sink.pos).toHaveLength(2);
  });
  it('dedup w obrebie jednej paczki (ten sam numer dwa razy)', async () => {
    const t = setup((u) => {
      const b = costPage(u);
      return { status: 200, body: u.pathname === '/invoices.json' && u.searchParams.get('page') === '1' ? [...b, b[0]] : b };
    });
    const r = await runImport(t.deps, '2026-11-01');
    expect(r.imported.purchaseOrders).toBe(2);
    expect(r.duplicates).toBe(1);
  });
  it('429 i 503 ze skryptowanego serwera: retry z backoffem i jitterem, potem sukces', async () => {
    const t = setup((u, n) => (n === 1 ? { status: 429, body: {} } : n === 2 ? { status: 503, body: {} } : n === 3 ? 'throw' : { status: 200, body: costPage(u) }));
    const r = await runImport(t.deps, '2026-11-01');
    expect(r.status).toBe('ok');
    expect(r.retries).toBe(3);
    expect(t.clock.sleeps).toHaveLength(3);
    expect(t.clock.sleeps[0] as number).toBeLessThanOrEqual(500);
    expect(t.clock.sleeps[1] as number).toBeLessThanOrEqual(1000);
    expect(t.clock.sleeps[2] as number).toBeLessThanOrEqual(2000);
  });
  it('401 nie jest powtarzane i daje status failed', async () => {
    const t = setup(() => ({ status: 401, body: {} }));
    const r = await runImport(t.deps, '2026-11-01');
    expect(r.status).toBe('failed');
    expect(r.retries).toBe(0);
    expect(r.failures.map((f) => f.kind)).toEqual(['fetch', 'fetch']);
    expect(r.failures[0]?.message).not.toContain('Bearer');
  });
  it('blad czesciowy zrodla: GR leza, PO przechodza (partial)', async () => {
    const t = setup((u) => (u.pathname === '/warehouse_documents.json' ? { status: 500, body: {} } : { status: 200, body: costPage(u) }));
    const r = await runImport({ ...t.deps, retry: { maxAttempts: 2, baseDelayMs: 1, maxDelayMs: 1 } }, '2026-11-01');
    expect(r.status).toBe('partial');
    expect(r.imported.purchaseOrders).toBe(2);
    expect(r.failures).toEqual([expect.objectContaining({ kind: 'fetch', attempts: 2 })]);
  });
  it('blad zapisu jednego rekordu: reszta idzie, nieudany wraca przy kolejnym imporcie', async () => {
    const t = setup((u) => ({ status: 200, body: costPage(u) }));
    t.sink.failOn.add('FZ_2');
    const r1 = await runImport(t.deps, '2026-11-01');
    expect(r1.status).toBe('partial');
    expect(r1.failures).toEqual([{ kind: 'purchase_order', externalId: 'FZ_2', message: 'db down' }]);
    expect(r1.imported).toEqual({ purchaseOrders: 1, goodsReceipts: 1 });
    t.sink.failOn.clear();
    const r2 = await runImport(t.deps, '2026-11-01');
    expect(r2).toMatchObject({ status: 'ok', imported: { purchaseOrders: 1, goodsReceipts: 0 }, duplicates: 2 });
  });
});
