import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0220_ledger_accounts_periods.sql', '0221_ledger_entries.sql', '0222_ledger_open_items.sql', '0223_ledger_bank_lines.sql'];

describe('migracje 0220-0223 ksiega glowna (W48)', () => {
  it('istnieja i mieszcza sie w zakresie 0220-0239', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
    for (const f of FILES) expect(Number(f.slice(0, 4))).toBeGreaterThanOrEqual(220);
  });
  it('zapis: trigger bilansu i okresu, brak DELETE, pozycje niezmienne, jeden storno na zapis', () => {
    const s = read('0221_ledger_entries.sql');
    expect(s).toMatch(/d <> c/);
    expect(s).toMatch(/okres % nie jest otwarty/);
    expect(s).toMatch(/UNIQUE INDEX ledger_entries_reverses_uq/);
    expect(s).toMatch(/UNIQUE \(source_kind, source_ref\)/);
    expect(s).not.toMatch(/GRANT[^;]*(DELETE|UPDATE)[^;]*ledger_lines/);
    expect(s).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('okres zamkniety nie wraca do otwartego', () => {
    expect(read('0220_ledger_accounts_periods.sql')).toMatch(/ledger_period_no_reopen/);
  });
  it('wiersz wyciagu idempotentny, rozrachunek unikalny po (kind, doc_ref)', () => {
    expect(read('0223_ledger_bank_lines.sql')).toMatch(/UNIQUE \(statement_ref, line_ref\)/);
    expect(read('0222_ledger_open_items.sql')).toMatch(/UNIQUE \(kind, doc_ref\)/);
  });
  it('kolumny tekstowe ksiegi na allowliscie', () => {
    const n = FILES.flatMap((f) => [...read(f).matchAll(/^\s+(\w+)\s+text\b/gm)]).length;
    expect(n).toBe(25);
    for (const c of ['ledger_accounts.code', 'ledger_entries.description', 'ledger_lines.side', 'ledger_bank_lines.reference', 'ledger_open_items.doc_ref']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
