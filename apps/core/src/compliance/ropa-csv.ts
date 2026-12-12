import type { RopaEntryRow } from './repos.js';

// M1-T13: eksport ROPA do CSV (art. 30 RODO). Separator srednik (polska konwencja),
// escapowanie wg RFC 4180. Wiersze rejestru nie zawieraja danych osobowych: to opisy
// czynnosci, podstawy prawne i nazwy firm (procesorow).

const HEADER = 'id;system_id;cel_przetwarzania;kategorie_danych;podstawa_prawna;retencja;procesorzy;aktualizacja';

// Escapuje pole wg RFC 4180: cudzyslow, srednik i nowa linia sa ujmowane w cudzyslowy.
function esc(v: string): string {
  if (/[";\n\r]/.test(v)) return `"${v.replaceAll('"', '""')}"`;
  return v;
}

/** RopaEntryRow -> wiersz CSV (bez id zmienianych; export jest odczytem rejestru). */
export function ropaToCsv(rows: readonly RopaEntryRow[]): string {
  const lines = [HEADER];
  for (const r of rows) {
    const fields = [
      r.id,
      r.systemId,
      r.purpose,
      r.categories.join(', '),
      r.legalBasis,
      r.retention,
      r.processors.join(', '),
      r.updatedAt.toISOString(),
    ];
    lines.push(fields.map(esc).join(';'));
  }
  return `${lines.join('\n')}\n`;
}
