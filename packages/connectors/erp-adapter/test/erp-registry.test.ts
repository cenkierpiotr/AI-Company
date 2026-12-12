import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { ifirmaAuthHeader } from '../src/providers/ifirma.js';
import { ErpAdapterError, ManualClock, MemoryKeyStore, assertSafeBaseUrl, createErpAdapter, runImport, seededRandom, erpConfigFromEnv, listErpProviders, nipHash, toMinor, toQty, type FetchLike } from '../src/index.js';

type Call = { url: string; headers: Record<string, string>; method?: string; body?: string };
function mock(routes: (url: URL) => unknown, calls: Call[] = []): FetchLike {
  return (url, init) => {
    calls.push({ url, headers: init.headers, method: init.method, ...(init.body ? { body: init.body } : {}) });
    const u = new URL(url);
    // wFirma find: numer strony w tresci zapytania (parameters.page), tu udostepniony trasom jako ?page=
    if (init.body) {
      const mod = Object.values(JSON.parse(init.body) as Record<string, { parameters?: { page?: number } }>)[0];
      if (mod?.parameters?.page !== undefined) u.searchParams.set('page', String(mod.parameters.page));
    }
    const body = routes(u);
    return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve(body) });
  };
}
const NIP = '5252445767';

describe('http: allowlista i https', () => {
  it('odrzuca http, port, IP, localhost, user:pass i obcy host', () => {
    for (const u of ['http://a.fakturownia.pl', 'https://a.fakturownia.pl:8443', 'https://127.0.0.1', 'https://localhost', 'https://u:p@a.fakturownia.pl', 'https://fakturownia.pl.evil.com', 'https://evilfakturownia.pl'])
      expect(() => assertSafeBaseUrl(u, ['fakturownia.pl'])).toThrow(ErpAdapterError);
    expect(assertSafeBaseUrl('https://firma.fakturownia.pl', ['fakturownia.pl']).hostname).toBe('firma.fakturownia.pl');
  });
  it('kwoty i ilosci bez float', () => {
    expect(toMinor('12,50')).toBe(1250);
    expect(toMinor('0.1')).toBe(10);
    expect(toQty('3,5000')).toBe('3.5');
    expect(() => toQty('-1')).toThrow();
  });
});

describe('rejestr', () => {
  it('lista providerow i konfiguracja z env', () => {
    expect(listErpProviders()).toContain('ifirma');
    expect(erpConfigFromEnv({})).toEqual({ provider: 'fake' });
    expect(() => erpConfigFromEnv({ ERP_PROVIDER: 'sap' })).toThrow(ErpAdapterError);
  });
  it('brak tokenu w env: blad z nazwa zmiennej, bez wartosci', () => {
    expect(() => createErpAdapter({ config: { provider: 'infakt' }, env: {}, fetch: mock(() => ({})) })).toThrow('ERP_INFAKT_API_KEY');
  });
  it('subdomena spoza wzorca odrzucona', () => {
    expect(() => createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'a.evil.com' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: mock(() => ({})) })).toThrow();
  });
});

describe('Fakturownia (nagrane odpowiedzi)', () => {
  const calls: Call[] = [];
  const fetchImpl = mock((u) => {
    const page = u.searchParams.get('page');
    if (u.pathname === '/invoices.json')
      return page === '1'
        ? [{ number: 'FZ 1/2026', issue_date: '2026-11-03', currency: 'PLN', buyer_tax_no: '525-244-57-67', positions: [{ code: 'A-1', quantity: '2', quantity_unit: 'szt', price_net: '10.50' }] },
           { number: 'FZ 2/2026', issue_date: '2026-11-04', currency: 'EUR', positions: [] },
           { number: 'FZ 0/2026', issue_date: '2026-01-01', currency: 'PLN', positions: [] }]
        : [];
    return page === '1' ? [{ number: 'PZ 1/2026', issue_date: '2026-11-05', oid: 'FZ 1/2026', warehouse_actions: [{ product_code: 'A-1', quantity: '2' }] }] : [];
  }, calls);
  const a = createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 'sekret' }, fetch: fetchImpl });
  it('PO: waluta PLN, filtr since, NIP jako hash, token w Bearer', async () => {
    const po = await a.listPurchaseOrders('2026-11-01');
    expect(po).toHaveLength(1);
    expect(po[0]).toMatchObject({ poNumber: 'FZ_1/2026', supplierNipHash: nipHash(NIP), lines: [{ lineNo: 1, sku: 'A-1', qty: '2', unitPriceMinor: 1050 }] });
    expect(calls[0]?.url.startsWith('https://firma.fakturownia.pl/')).toBe(true);
    expect(calls[0]?.headers['Authorization']).toBe('Bearer sekret');
    expect(calls[0]?.url).not.toContain('sekret');
  });
  it('GR: PZ powiazany przez oid', async () => {
    expect(await a.listGoodsReceipts('2026-11-01')).toEqual([{ grNumber: 'PZ_1/2026', poNumber: 'FZ_1/2026', receiptDate: '2026-11-05', erpDocType: 'PZ', lines: [{ lineNo: 1, sku: 'A-1', qty: '2', unit: 'szt' }] }]);
  });
  it('GR bez powiazania z PO rzuca', async () => {
    const b = createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 't' }, fetch: mock((u) => (u.searchParams.get('page') === '1' ? [{ number: 'PZ 9', issue_date: '2026-11-05', warehouse_actions: [] }] : [])) });
    // Fala 45: blad pojedynczego dokumentu nie przerywa partii, trafia do drainSkipped.
    await expect(b.listGoodsReceipts('2026-11-01')).resolves.toEqual([]);
    expect(b.drainSkipped?.()).toEqual([{ kind: 'goods_receipt', externalId: 'PZ_9', message: expect.stringContaining('nie ma powiazanego zamowienia') }]);
  });
  it('status HTTP != 2xx: blad bez tokenu', async () => {
    const f: FetchLike = () => Promise.resolve({ ok: false, status: 401, json: () => Promise.resolve({}) });
    const b = createErpAdapter({ config: { provider: 'fakturownia', subdomain: 'firma' }, env: { ERP_FAKTUROWNIA_TOKEN: 'sekret' }, fetch: f });
    await expect(b.listPurchaseOrders('2026-11-01')).rejects.toThrow(/401/);
    await expect(b.listPurchaseOrders('2026-11-01')).rejects.not.toThrow(/sekret/);
  });
});

describe('wFirma (odpowiedzi w ksztalcie z doc.wfirma.pl)', () => {
  const calls: Call[] = [];
  const env = { ERP_WFIRMA_ACCESS_KEY: 'a', ERP_WFIRMA_SECRET_KEY: 's', ERP_WFIRMA_APP_KEY: 'p' };
  const ok = { status: { code: 'OK' } };
  const wrap = (mod: string, rec: string, rows: unknown[]) => ({
    [mod]: { ...Object.fromEntries(rows.map((r, i) => [String(i), { [rec]: r }])), parameters: { limit: '100', page: '1', total: String(rows.length) } },
    ...ok,
  });
  const a = createErpAdapter({
    config: { provider: 'wfirma', companyId: '77' },
    env,
    fetch: mock((u) => {
      const first = u.searchParams.get('page') === '1';
      if (u.pathname === '/expenses/find')
        return wrap('expenses', 'expense', first ? [{ id: '10', fullnumber: 'KS 1', date: '2026-11-03', currency: 'PLN', tax_evaluation_method: 'netto', contractor: { id: '55' },
          expense_parts: { '0': { expense_part: { id: '1', good: { id: '9' }, count: '4.0000', unit: 'kg', price: '2.25' } } } }] : []);
      if (u.pathname === '/contractors/get/55') return wrap('contractors', 'contractor', [{ id: '55', nip: NIP }]);
      if (u.pathname === '/goods/get/9') return wrap('goods', 'good', [{ id: '9', code: 'B-2' }]);
      return wrap('warehouse_documents', 'warehouse_document', first ? [{ id: '20', fullnumber: 'PZ 3', date: '2026-11-06', description: 'KS 1',
        warehouse_document_contents: { '0': { warehouse_document_content: { good: { id: '9' }, count: '4.0000', unit_count: '4.0000', unit: 'kg' } } } }] : []);
    }, calls),
  });
  it('PO i GR: kontrahent i towar dopytywane po id, PZ z warehouse_document_p_z', async () => {
    expect((await a.listPurchaseOrders('2026-11-01'))[0]).toMatchObject({ poNumber: 'KS_1', supplierNipHash: nipHash(NIP), lines: [{ sku: 'B-2', qty: '4', unit: 'kg', unitPriceMinor: 225 }] });
    expect((await a.listGoodsReceipts('2026-11-01'))[0]).toMatchObject({ grNumber: 'PZ_3', poNumber: 'KS_1', lines: [{ sku: 'B-2', qty: '4' }] });
    expect(calls[0]?.headers).toMatchObject({ accessKey: 'a', secretKey: 's', appKey: 'p' });
    expect(calls[0]?.url).toContain('company_id=77');
    expect(calls.some((c) => new URL(c.url).pathname === '/warehouse_document_p_z/find')).toBe(true);
    const find = calls.find((c) => new URL(c.url).pathname === '/expenses/find');
    expect(find?.method).toBe('POST');
    expect(JSON.parse(find?.body ?? '{}')).toEqual({ expenses: { parameters: { page: 1, limit: 100 } } });
    expect(new URL(find?.url ?? 'https://x').searchParams.has('page')).toBe(false);
  });
  it('status inny niz OK rzuca z kodem', async () => {
    const b = createErpAdapter({ config: { provider: 'wfirma' }, env, fetch: mock(() => ({ status: { code: 'AUTH' } })) });
    await expect(b.listPurchaseOrders('2026-11-01')).rejects.toThrow(/AUTH/);
  });
  it('ignorowany parametr page nie powiela rekordow', async () => {
    const same: Record<string, unknown> = wrap('expenses', 'expense', [{ id: '10', fullnumber: 'KS 1', date: '2026-11-03', currency: 'PLN', contractor: { nip: NIP }, expense_parts: { '0': { expense_part: { good: { code: 'Z-1' }, count: '1', price: '1.00' } } } }]);
    const parameters = { limit: '100', page: '1', total: '999' };
    same['expenses'] = { ...(same['expenses'] as object), parameters };
    const b = createErpAdapter({ config: { provider: 'wfirma' }, env, fetch: mock(() => same) });
    expect(await b.listPurchaseOrders('2026-11-01')).toHaveLength(1);
  });
  it('ceny brutto: dokument pominiety i zgloszony, reszta zaimportowana', async () => {
    const good = { id: '2', fullnumber: 'K2', date: '2026-11-03', currency: 'PLN', contractor: { nip: NIP }, expense_parts: { '0': { expense_part: { good: { code: 'Z-1' }, count: '1', price: '1.00' } } } };
    const bad = { id: '1', fullnumber: 'K1', date: '2026-11-03', tax_evaluation_method: 'brutto' };
    const b = createErpAdapter({ config: { provider: 'wfirma' }, env, fetch: mock(() => wrap('expenses', 'expense', [bad, good])) });
    const out = await b.listPurchaseOrders('2026-11-01');
    expect(out.map((p) => p.poNumber)).toEqual(['K2']);
    const skipped = b.drainSkipped?.() ?? [];
    expect(skipped).toHaveLength(1);
    expect(skipped[0]).toMatchObject({ kind: 'purchase_order', externalId: 'K1' });
    expect(skipped[0]?.message).toMatch(/brutto/);
    expect(b.drainSkipped?.()).toEqual([]);
  });
  it('PZ bez description: pominiety, import idzie dalej, raport partial', async () => {
    const mkLine = { '0': { warehouse_document_content: { good: { code: 'Z-1' }, unit_count: '1', unit: 'szt' } } };
    const docs = [
      { id: '1', fullnumber: 'PZ 1', date: '2026-11-03', description: '', warehouse_document_contents: mkLine },
      { id: '2', fullnumber: 'PZ 2', date: '2026-11-03', description: 'K2', warehouse_document_contents: mkLine },
    ];
    const b = createErpAdapter({ config: { provider: 'wfirma' }, env, fetch: mock((u) => (u.pathname.startsWith('/warehouse_document_p_z') ? wrap('warehouse_document_p_zs', 'warehouse_document_p_z', docs) : wrap('expenses', 'expense', []))) });
    const store = new MemoryKeyStore();
    const saved: string[] = [];
    const report = await runImport(
      { provider: 'wfirma', adapter: b, store, sink: { savePurchaseOrder: () => Promise.resolve(), saveGoodsReceipt: (g) => { saved.push(g.grNumber); return Promise.resolve(); } }, clock: new ManualClock(0), random: seededRandom(1) },
      '2026-11-01',
    );
    expect(saved).toEqual(['PZ_2']);
    expect(report.status).toBe('partial');
    expect(report.failures).toHaveLength(1);
    expect(report.failures[0]).toMatchObject({ kind: 'goods_receipt', externalId: 'PZ_1' });
  });
});

describe('inFakt i iFirma (nagrane odpowiedzi)', () => {
  it('inFakt: PO z kosztow, brak PZ', async () => {
    const calls: Call[] = [];
    const a = createErpAdapter({ config: { provider: 'infakt' }, env: { ERP_INFAKT_API_KEY: 'k' }, fetch: mock((u) => ({ entities: u.searchParams.get('offset') === '0' ? [{ number: 'K/1', invoice_date: '2026-11-02', seller_tax_code: NIP, services: [{ name: 'Usluga', quantity: 1, unit: 'szt', net_price: 12300 }] }] : [] }), calls) });
    expect(await a.listPurchaseOrders('2026-11-01')).toMatchObject([{ poNumber: 'K/1', lines: [{ unitPriceMinor: 12300 }] }]);
    expect(await a.listGoodsReceipts('2026-11-01')).toEqual([]);
    expect(calls[0]?.headers['X-inFakt-ApiKey']).toBe('k');
  });
  it('iFirma: brak odczytu wydatkow w API (blad), brak PZ', async () => {
    const a = createErpAdapter({ config: { provider: 'ifirma', user: 'jan' }, env: { ERP_IFIRMA_EXPENSE_KEY: '00ff10ab' }, fetch: mock(() => ({})) });
    await expect(a.listPurchaseOrders('2026-11-01')).rejects.toThrow(/nie udostepnia/);
    expect(await a.listGoodsReceipts('2026-11-01')).toEqual([]);
  });
  it('iFirma: naglowek Authentication = HMAC-SHA1(url bez query + login + nazwa klucza + tresc)', () => {
    const key = '00ff10ab';
    const sig = createHmac('sha1', Buffer.from(key, 'hex')).update('https://www.ifirma.pl/iapi/faktury.json' + 'jan' + 'faktura').digest('hex');
    expect(ifirmaAuthHeader({ user: 'jan', keyName: 'faktura', keyHex: key, url: 'https://www.ifirma.pl/iapi/faktury.json?dataOd=2026-11-01' })).toBe(`IAPIS user=jan, hmac-sha1=${sig}`);
    const withBody = createHmac('sha1', Buffer.from(key, 'hex')).update('https://www.ifirma.pl/iapi/x.json' + 'jan' + 'wydatek' + '{"a":1}').digest('hex');
    expect(ifirmaAuthHeader({ user: 'jan', keyName: 'wydatek', keyHex: key, url: 'https://www.ifirma.pl/iapi/x.json', body: '{"a":1}' })).toContain(withBody);
  });
});
