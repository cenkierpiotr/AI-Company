import type { Queryable } from '../../safety/counter-store.js';
import type { CanonicalInvoice, IngestSource, Taint } from './canonical.js';

export interface DocumentRef {
  source: IngestSource;
  blobRef: string;
  sha256: string;
  mime: 'application/xml' | 'application/pdf' | 'message/rfc822';
}

export type InvoiceStatus = 'ingested' | 'pending_aux' | 'needs_attention';

export interface InvoiceRecord {
  id: string;
  dedupKey: string;
  taint: Taint;
  status: InvoiceStatus;
  correctsId: string | null;
  invoice: CanonicalInvoice;
  documents: DocumentRef[];
}

export interface InvoiceRepo {
  findByKsefNumber(n: string): Promise<InvoiceRecord | null>;
  findByDedupKey(k: string): Promise<InvoiceRecord | null>;
  /** Wszystkie rekordy o tym numerze i kwocie brutto (do laczenia KSeF z odczytem pomocniczym). */
  findByNumberGross(number: string, grossMinor: number): Promise<InvoiceRecord[]>;
  /** Wskazanie faktury korygowanej (po numerze KSeF, a gdy brak po numerze faktury). */
  findCorrected(ref: { number: string; ksefNumber: string | null }): Promise<InvoiceRecord | null>;
  insert(rec: Omit<InvoiceRecord, 'id'>): Promise<InvoiceRecord>;
  /** Awans rekordu pomocniczego danymi z KSeF (dokumenty zostaja). */
  promote(id: string, rec: Omit<InvoiceRecord, 'id' | 'documents'>): Promise<InvoiceRecord>;
  /** false gdy dokument o tym sha256 juz jest dolaczony. */
  addDocument(id: string, doc: DocumentRef): Promise<boolean>;
}

export class InMemoryInvoiceRepo implements InvoiceRepo {
  readonly records = new Map<string, InvoiceRecord>();
  private seq = 0;
  async findByKsefNumber(n: string): Promise<InvoiceRecord | null> {
    return [...this.records.values()].find((r) => r.invoice.ksefNumber === n) ?? null;
  }
  async findByDedupKey(k: string): Promise<InvoiceRecord | null> {
    return [...this.records.values()].find((r) => r.dedupKey === k) ?? null;
  }
  async findByNumberGross(number: string, grossMinor: number): Promise<InvoiceRecord[]> {
    return [...this.records.values()].filter((r) => r.invoice.number === number && r.invoice.grossMinor === grossMinor);
  }
  async findCorrected(ref: { number: string; ksefNumber: string | null }): Promise<InvoiceRecord | null> {
    const all = [...this.records.values()].filter((r) => r.invoice.kind !== 'correction');
    return (ref.ksefNumber ? all.find((r) => r.invoice.ksefNumber === ref.ksefNumber) : undefined) ?? all.find((r) => r.invoice.number === ref.number) ?? null;
  }
  async insert(rec: Omit<InvoiceRecord, 'id'>): Promise<InvoiceRecord> {
    const id = `inv-${++this.seq}`;
    const row = { ...rec, id, documents: [...rec.documents] };
    this.records.set(id, row);
    return row;
  }
  async promote(id: string, rec: Omit<InvoiceRecord, 'id' | 'documents'>): Promise<InvoiceRecord> {
    const cur = this.records.get(id);
    if (!cur) throw new Error(`brak faktury ${id}`);
    const next = { ...rec, id, documents: cur.documents };
    this.records.set(id, next);
    return next;
  }
  async addDocument(id: string, doc: DocumentRef): Promise<boolean> {
    const cur = this.records.get(id);
    if (!cur) throw new Error(`brak faktury ${id}`);
    if (cur.documents.some((d) => d.sha256 === doc.sha256)) return false;
    cur.documents.push(doc);
    return true;
  }
}

const asCanon = (r: Record<string, unknown>): CanonicalInvoice => ({
  source: r['source'] as IngestSource,
  ksefNumber: (r['ksef_number'] as string | null) ?? null,
  kind: r['kind'] as CanonicalInvoice['kind'],
  number: String(r['invoice_number']),
  issueDate: r['issue_date'] === null || r['issue_date'] === undefined ? null : String(r['issue_date']).slice(0, 10),
  nip: (r['nip'] as string | null) ?? null,
  vendorName: (r['vendor_name'] as string | null) ?? null,
  currency: String(r['currency']),
  netMinor: r['net_minor'] === null ? null : Number(r['net_minor']),
  vatMinor: r['vat_minor'] === null ? null : Number(r['vat_minor']),
  grossMinor: Number(r['gross_minor']),
  dueDate: r['due_date'] === null || r['due_date'] === undefined ? null : String(r['due_date']).slice(0, 10),
  lines: [],
  correction: null,
});

const SELECT = `SELECT i.*, c.nip FROM invoices i LEFT JOIN counterparties c ON c.id = i.counterparty_id`;

const asRecord = async (db: Queryable, r: Record<string, unknown>): Promise<InvoiceRecord> => {
  const docs = await db.query('SELECT source, blob_ref, sha256, mime FROM invoice_documents WHERE invoice_id = $1 ORDER BY created_at', [r['id']]);
  return {
    id: String(r['id']),
    dedupKey: String(r['dedup_key']),
    taint: r['taint'] as Taint,
    status: r['status'] as InvoiceStatus,
    correctsId: (r['corrects_invoice_id'] as string | null) ?? null,
    invoice: asCanon(r),
    documents: docs.rows.map((d) => ({
      source: d['source'] as IngestSource,
      blobRef: String(d['blob_ref']),
      sha256: String(d['sha256']),
      mime: d['mime'] as DocumentRef['mime'],
    })),
  };
};

/** Implementacja Pg (kolumny jak w migracji 0043); testowana na atrapach, int na serwerze testowym. */
export class PgInvoiceRepo implements InvoiceRepo {
  constructor(private readonly db: Queryable) {}

  private async one(where: string, params: unknown[]): Promise<InvoiceRecord | null> {
    const r = await this.db.query(`${SELECT} WHERE ${where} LIMIT 1`, params);
    return r.rows[0] ? asRecord(this.db, r.rows[0]) : null;
  }
  findByKsefNumber(n: string): Promise<InvoiceRecord | null> {
    return this.one('i.ksef_number = $1', [n]);
  }
  findByDedupKey(k: string): Promise<InvoiceRecord | null> {
    return this.one('i.dedup_key = $1', [k]);
  }
  async findByNumberGross(number: string, grossMinor: number): Promise<InvoiceRecord[]> {
    const r = await this.db.query(`${SELECT} WHERE i.invoice_number = $1 AND i.gross_minor = $2`, [number, grossMinor]);
    return Promise.all(r.rows.map((x) => asRecord(this.db, x)));
  }
  findCorrected(ref: { number: string; ksefNumber: string | null }): Promise<InvoiceRecord | null> {
    return this.one(`i.kind <> 'correction' AND (i.ksef_number = $1 OR i.invoice_number = $2) ORDER BY (i.ksef_number = $1) DESC NULLS LAST`, [ref.ksefNumber, ref.number]);
  }

  private async upsertCounterparty(inv: CanonicalInvoice): Promise<string | null> {
    if (!inv.nip) return null;
    const r = await this.db.query(
      `INSERT INTO counterparties (nip, name) VALUES ($1, $2) ON CONFLICT (nip) DO UPDATE SET nip = EXCLUDED.nip RETURNING id`,
      [inv.nip, inv.vendorName ?? inv.nip],
    );
    return String(r.rows[0]?.['id']);
  }

  async insert(rec: Omit<InvoiceRecord, 'id'>): Promise<InvoiceRecord> {
    const inv = rec.invoice;
    const cp = await this.upsertCounterparty(inv);
    const r = await this.db.query(
      `INSERT INTO invoices (ksef_number, dedup_key, source, taint, status, kind, invoice_number, issue_date, counterparty_id, vendor_name, currency, net_minor, vat_minor, gross_minor, due_date, corrects_invoice_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16) RETURNING id`,
      [inv.ksefNumber, rec.dedupKey, inv.source, rec.taint, rec.status, inv.kind, inv.number, inv.issueDate, cp, inv.vendorName, inv.currency, inv.netMinor, inv.vatMinor, inv.grossMinor, inv.dueDate, rec.correctsId],
    );
    const id = String(r.rows[0]?.['id']);
    for (const l of inv.lines) {
      await this.db.query('INSERT INTO invoice_lines (invoice_id, line_no, name, net_minor, vat_rate) VALUES ($1,$2,$3,$4,$5)', [id, l.no, l.name, l.netMinor, l.rate]);
    }
    for (const d of rec.documents) await this.addDocument(id, d);
    return { ...rec, id };
  }

  async promote(id: string, rec: Omit<InvoiceRecord, 'id' | 'documents'>): Promise<InvoiceRecord> {
    const inv = rec.invoice;
    const cp = await this.upsertCounterparty(inv);
    await this.db.query(
      `UPDATE invoices SET ksef_number=$2, dedup_key=$3, source=$4, taint=$5, status=$6, kind=$7, issue_date=$8, counterparty_id=$9, net_minor=$10, vat_minor=$11, due_date=$12, corrects_invoice_id=$13 WHERE id=$1`,
      [id, inv.ksefNumber, rec.dedupKey, inv.source, rec.taint, rec.status, inv.kind, inv.issueDate, cp, inv.netMinor, inv.vatMinor, inv.dueDate, rec.correctsId],
    );
    for (const l of inv.lines) {
      await this.db.query('INSERT INTO invoice_lines (invoice_id, line_no, name, net_minor, vat_rate) VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING', [id, l.no, l.name, l.netMinor, l.rate]);
    }
    const cur = await this.one('i.id = $1', [id]);
    if (!cur) throw new Error(`brak faktury ${id}`);
    return cur;
  }

  async addDocument(id: string, doc: DocumentRef): Promise<boolean> {
    const r = await this.db.query(
      'INSERT INTO invoice_documents (invoice_id, source, blob_ref, sha256, mime) VALUES ($1,$2,$3,$4,$5) ON CONFLICT (invoice_id, sha256) DO NOTHING RETURNING id',
      [id, doc.source, doc.blobRef, doc.sha256, doc.mime],
    );
    return r.rows.length > 0;
  }
}
