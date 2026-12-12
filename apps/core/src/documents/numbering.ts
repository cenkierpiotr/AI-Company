import type { AuditPool } from '../audit/pool.js';

// M5-T02: numeracja dokumentow <typ>/<rok>/<numer>. Atomowo: licznik per (typ, rok) zwiekszany jednym
// INSERT ... ON CONFLICT DO UPDATE ... RETURNING w transakcji wywolujacego. Rollback cofa tez licznik,
// wiec numery nie maja luk; gdyby ktos uzyl osobnej transakcji, luka po rollbacku jest dopuszczalna
// (numer nigdy nie jest wydany dwa razy).

export const DOC_TYPE_RE = /^[A-Z0-9_-]{1,16}$/;
const NUMBER_RE = /^([A-Z0-9_-]{1,16})\/(\d{4})\/(\d{1,9})$/;

export function formatDocumentNumber(docType: string, year: number, seq: number): string {
  if (!DOC_TYPE_RE.test(docType)) throw new Error('Niepoprawny typ dokumentu (wielkie litery, cyfry, _ lub -).');
  if (!Number.isInteger(year) || year < 2000 || year > 2999) throw new Error('Rok poza zakresem 2000-2999.');
  if (!Number.isInteger(seq) || seq < 1 || seq > 999_999_999) throw new Error('Numer kolejny poza zakresem.');
  return `${docType}/${year}/${seq}`;
}

export function parseDocumentNumber(n: string): { docType: string; year: number; seq: number } | null {
  const m = NUMBER_RE.exec(n);
  return m ? { docType: m[1]!, year: Number(m[2]), seq: Number(m[3]) } : null;
}

export interface NumberAllocator {
  next(docType: string, year: number): Promise<string>;
}

export class InMemoryNumberAllocator implements NumberAllocator {
  private readonly counters = new Map<string, number>();
  async next(docType: string, year: number): Promise<string> {
    const key = `${docType}|${year}`;
    const seq = (this.counters.get(key) ?? 0) + 1;
    this.counters.set(key, seq);
    return formatDocumentNumber(docType, year, seq);
  }
}

const Q_NEXT = `INSERT INTO document_number_counters (doc_type, year, last_number) VALUES ($1, $2, 1)
   ON CONFLICT (doc_type, year) DO UPDATE SET last_number = document_number_counters.last_number + 1
   RETURNING last_number`;

// Pg: wiersz licznika jest blokowany do konca transakcji, wiec rownolegle zadania ustawiaja sie w kolejce.
export class PgNumberAllocator implements NumberAllocator {
  constructor(private readonly pool: Pick<AuditPool, 'query'>) {}
  async next(docType: string, year: number): Promise<string> {
    formatDocumentNumber(docType, year, 1); // walidacja wejscia przed zapytaniem
    const { rows } = await this.pool.query(Q_NEXT, [docType, year]);
    const row = rows[0] as { last_number: number | string } | undefined;
    if (!row) throw new Error('Licznik dokumentow nie zwrocil wartosci.');
    return formatDocumentNumber(docType, year, Number(row.last_number));
  }
}
