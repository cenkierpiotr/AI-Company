import type { ErpAdapter, SkippedRecord } from '../adapter.js';
import { GoodsReceiptSchema, PurchaseOrderSchema, type GoodsReceipt, type PurchaseOrder } from '../types.js';
import { ErpAdapterError, MAX_PAGES, docNo, asRec, assertSafeBaseUrl, erpGetJson, erpPostJson, isoDay, items, nipHash, sku64, str, toMinor, toQty, type FetchLike } from '../http.js';

// wFirma API2 (doc.wfirma.pl): host api2.wfirma.pl, akcje /<modul>/find|get, inputFormat/outputFormat=json, company_id przy wielu firmach.
// Odpowiedz JSON: { "<modul_mnogi>": { "0": { "<rekord>": {...} }, "parameters": { limit, page, total } }, "status": { "code": "OK" } }.
// PO = wydatki (/expenses/find; pozycje w `expense_parts`, kontrahent tylko jako {id}, NIP z /contractors/get/{id}, kod towaru z /goods/get/{id}).
// GR = PZ z /warehouse_document_p_z/find (pozycje `warehouse_document_contents`: name, good{id}, count, unit_count, unit, price).
// Paginacja (doc.wfirma.pl, "Konstruowanie zapytan find"): page (od 1) i limit w tresci zapytania (`parameters`), nie w URL; wysylamy POST z JSON
// (kolekcja Postman pokazuje GET z trescia, ktorego fetch nie wspiera; przyklady PHP wysylaja akcje POST-em). Odpowiedz: parameters.total.
// NIEZWERYFIKOWANE na zywym koncie: naglowki accessKey/secretKey/appKey (dokumentacja opisuje Basic, OAuth 1.0a PLAINTEXT i OAuth 2),
// metoda POST vs GET dla find, nazwa modulu w tresci dla warehouse_document_p_z, numer dokumentu `fullnumber` wydatku, powiazanie PZ z PO przez `description`.
export interface WfirmaOptions { accessKey: string; secretKey: string; appKey: string; companyId?: string; fetch: FetchLike }

const PAGE_LIMIT = 100;

type Ctx = { o: WfirmaOptions; contractors: Map<string, string | null>; goods: Map<string, string> };

async function call(o: WfirmaOptions, path: string, params: Record<string, string>, findBody?: Record<string, unknown>): Promise<Record<string, unknown>> {
  const url = new URL(path, assertSafeBaseUrl('https://api2.wfirma.pl', ['wfirma.pl']));
  url.searchParams.set('inputFormat', 'json');
  url.searchParams.set('outputFormat', 'json');
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
  if (o.companyId && /^\d{1,12}$/.test(o.companyId)) url.searchParams.set('company_id', o.companyId);
  const headers = { accessKey: o.accessKey, secretKey: o.secretKey, appKey: o.appKey, Accept: 'application/json' };
  const root = asRec(findBody ? await erpPostJson(o.fetch, url, headers, findBody) : await erpGetJson(o.fetch, url, headers));
  const code = str(asRec(root['status'])['code']);
  if (code !== 'OK') throw new ErpAdapterError(`wFirma zwrocila status ${/^[A-Z _]{1,64}$/.test(code) ? code : 'inny niz OK'}`);
  return root;
}

/** Rozpakowuje wpis z jedyną gałęzią ("0": { "expense": {...} }); płaski rekord zwraca bez zmian. */
function inner(v: unknown): Record<string, unknown> {
  const vals = Object.values(asRec(v));
  return vals.length === 1 && typeof vals[0] === 'object' && vals[0] !== null ? asRec(vals[0]) : asRec(v);
}

/** Rekordy z gałęzi modułu (klucze numeryczne); rekord jest jedyną gałęzią wewnątrz wpisu ("0": { "expense": {...} }). */
function records(root: Record<string, unknown>): Record<string, unknown>[] {
  const out: Record<string, unknown>[] = [];
  for (const [k, v] of Object.entries(root)) {
    if (k === 'status') continue;
    for (const [ik, iv] of Object.entries(asRec(v))) {
      if (!/^\d+$/.test(ik)) continue;
      out.push(inner(iv));
    }
  }
  return out;
}

function total(root: Record<string, unknown>): number | null {
  for (const [k, v] of Object.entries(root)) {
    if (k === 'status') continue;
    const t = Number(asRec(asRec(v)['parameters'])['total']);
    if (Number.isFinite(t)) return t;
  }
  return null;
}

async function pages(o: WfirmaOptions, path: string): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  const seen = new Set<string>();
  for (let page = 1; page <= MAX_PAGES; page++) {
    // Wg doc.wfirma.pl (sekcja "Konstruowanie zapytan find") page (od 1) i limit sa w tresci zapytania: { "<modul>": { "parameters": { "page", "limit" } } }.
    const mod = path.split('/')[1] as string;
    const root = await call(o, path, {}, { [mod]: { parameters: { page, limit: PAGE_LIMIT } } });
    const batch = records(root);
    // Ochrona przed ignorowanym parametrem page: brak nowych id oznacza koniec (zamiast powtarzania strony 1).
    const fresh = batch.filter((r) => {
      const id = str(r['id']);
      if (!id) return true;
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    });
    if (fresh.length === 0) break;
    out.push(...fresh);
    const t = total(root);
    if (t !== null && out.length >= t) break;
  }
  return out;
}

async function contractorNipHash(c: Ctx, contractor: unknown): Promise<string | null> {
  const r = asRec(contractor);
  if (r['nip'] !== undefined) return nipHash(r['nip']);
  const id = str(r['id']);
  if (!id || id === '0') return null;
  if (!c.contractors.has(id)) {
    const rec = records(await call(c.o, `/contractors/get/${encodeURIComponent(id)}`, {}))[0];
    c.contractors.set(id, nipHash(asRec(rec)['nip']));
  }
  return c.contractors.get(id) ?? null;
}

async function goodSku(c: Ctx, good: unknown, fallbackName: unknown): Promise<string> {
  const g = asRec(good);
  if (str(g['code'])) return sku64(str(g['code']));
  const id = str(g['id']) || (typeof good === 'string' || typeof good === 'number' ? str(good) : '');
  if (!id || id === '0') return sku64(str(fallbackName) || 'brak');
  if (!c.goods.has(id)) {
    const rec = records(await call(c.o, `/goods/get/${encodeURIComponent(id)}`, {}))[0];
    c.goods.set(id, sku64(str(asRec(rec)['code']) || str(fallbackName) || id));
  }
  return c.goods.get(id) as string;
}

export class WfirmaAdapter implements ErpAdapter {
  readonly name = 'wfirma';
  private skipped: SkippedRecord[] = [];
  constructor(private readonly o: WfirmaOptions) {}

  async listPurchaseOrders(since: string): Promise<PurchaseOrder[]> {
    const from = isoDay(since);
    const c: Ctx = { o: this.o, contractors: new Map(), goods: new Map() };
    const out: PurchaseOrder[] = [];
    this.skipped = [];
    for (const e of await pages(this.o, '/expenses/find')) {
      try {
      const orderDate = isoDay(e['date']);
      if (orderDate < from) continue;
      if (str(e['currency']) && str(e['currency']) !== 'PLN') continue;
      if (str(e['tax_evaluation_method']) === 'brutto') throw new ErpAdapterError(`wydatek ${docNo(str(e['fullnumber']))} ma ceny brutto (brak stawki VAT w odpowiedzi)`);
      const lines: { lineNo: number; sku: string; qty: string; unit: string; unitPriceMinor: number }[] = [];
      for (const [i, part] of items(e['expense_parts']).entries()) {
        const x = inner(part);
        lines.push({ lineNo: i + 1, sku: await goodSku(c, x['good'] ?? x['good_id'], x['name']), qty: toQty(x['count'] ?? '1'), unit: str(x['unit']) || 'szt', unitPriceMinor: toMinor(x['price']) });
      }
      out.push(PurchaseOrderSchema.parse({ poNumber: docNo(str(e['fullnumber'])), supplierNipHash: await contractorNipHash(c, e['contractor']), orderDate, currency: 'PLN', lines }));
      } catch (err) {
        this._skip('purchase_order', e, err);
      }
    }
    return out;
  }

  async listGoodsReceipts(since: string): Promise<GoodsReceipt[]> {
    const from = isoDay(since);
    const c: Ctx = { o: this.o, contractors: new Map(), goods: new Map() };
    const out: GoodsReceipt[] = [];
    this.skipped = [];
    for (const w of await pages(this.o, '/warehouse_document_p_z/find')) {
      try {
      const receiptDate = isoDay(w['date']);
      if (receiptDate < from) continue;
      const grNumber = docNo(str(w['fullnumber']));
      const poNumber = docNo(str(w['description']));
      if (!poNumber) throw new ErpAdapterError(`dokument ${grNumber} nie wskazuje zamowienia`);
      const lines: { lineNo: number; sku: string; qty: string; unit: string }[] = [];
      for (const [i, content] of items(w['warehouse_document_contents']).entries()) {
        const x = inner(content);
        lines.push({ lineNo: i + 1, sku: await goodSku(c, x['good'], x['name']), qty: toQty(x['unit_count'] ?? x['count']), unit: str(x['unit']) || 'szt' });
      }
      out.push(GoodsReceiptSchema.parse({ grNumber, poNumber, receiptDate, erpDocType: 'PZ', lines }));
      } catch (err) {
        this._skip('goods_receipt', w, err);
      }
    }
    return out;
  }

  /** Blad pojedynczego dokumentu nie przerywa listowania: dokument trafia tu, a pipeline wpisuje go do failures raportu. */
  private _skip(kind: SkippedRecord['kind'], rec: Record<string, unknown>, err: unknown): void {
    const externalId = docNo(str(rec['fullnumber'])) || str(rec['id']) || undefined;
    const raw = err instanceof Error ? err.message : 'nieznany blad';
    this.skipped.push({ kind, ...(externalId ? { externalId } : {}), message: raw.slice(0, 300) });
  }

  drainSkipped(): SkippedRecord[] {
    const out = this.skipped;
    this.skipped = [];
    return out;
  }
}
