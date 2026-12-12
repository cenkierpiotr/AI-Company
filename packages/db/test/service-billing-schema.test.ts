import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');

describe('migracje 0286-0287 service-billing (W49)', () => {
  it('istnieja', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(['0286_billing_rates_time.sql', '0287_billing_invoice_drafts.sql']));
  });
  it('cennik i wpisy czasu: unikalnosc, zakres minut, stawka dodatnia, GRANT', () => {
    const s = read('0286_billing_rates_time.sql');
    expect(s).toMatch(/UNIQUE \(client_ref, role, valid_from\)/);
    expect(s).toMatch(/minutes BETWEEN 1 AND 1440/);
    expect(s).toMatch(/hourly_rate_minor > 0/);
    expect(s).toMatch(/entry_key\s+text NOT NULL UNIQUE/);
    expect(s).toMatch(/GRANT SELECT, INSERT ON sb_time_entries TO app_rw/);
  });
  it('szkic: brutto = netto + VAT, zatwierdzenie wymaga czlowieka, wpis rozliczony raz', () => {
    const s = read('0287_billing_invoice_drafts.sql');
    expect(s).toMatch(/CHECK \(gross_minor = net_minor \+ vat_minor\)/);
    expect(s).toMatch(/status = 'draft' OR approved_by IS NOT NULL/);
    expect(s).toMatch(/entry_id\s+uuid UNIQUE/);
    expect(s).toMatch(/UNIQUE \(client_ref, period_from, period_to\)/);
  });
  it('kolumny tekstowe service-billing na allowliscie', () => {
    for (const c of ['sb_rate_cards.role', 'sb_time_entries.description', 'sb_invoice_drafts.status', 'sb_invoice_draft_lines.description']) expect(ALLOWED_TEXT_COLUMNS).toContain(c);
  });
});
