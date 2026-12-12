import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';
import { ALLOWED_TEXT_COLUMNS } from './helpers/text-columns-allowlist.js';

const read = (f: string): string => readFileSync(join(DEFAULT_DIR, f), 'utf8');
const FILES = ['0302_controls.sql', '0303_control_tests.sql', '0304_control_risk_links.sql', '0305_ia_audits.sql', '0306_ia_findings.sql', '0307_ia_actions.sql', '0308_ia_reports.sql'];

describe('migracje 0302-0308 kontrole i audyt wewnetrzny (W50/W51)', () => {
  it('istnieja i mieszcza sie w zakresie 0302-0319', () => {
    expect(listMigrationFiles()).toEqual(expect.arrayContaining(FILES));
    for (const f of FILES) expect(Number(f.slice(0, 4))).toBeGreaterThanOrEqual(302);
  });
  it('zadna migracja nie nadaje DELETE (bez kasowania dowodow)', () => {
    for (const f of FILES) expect(read(f)).not.toMatch(/GRANT[^;]*DELETE/);
  });
  it('kontrole: unikalnosc, aktywna wymaga zatwierdzajacego; testy i powiazania tylko dopisywane', () => {
    const c = read('0302_controls.sql');
    expect(c).toMatch(/UNIQUE INDEX controls_owner_title_uq/);
    expect(c).toMatch(/CHECK \(status = 'draft' OR approved_by IS NOT NULL\)/);
    expect(read('0303_control_tests.sql')).not.toMatch(/GRANT[^;]*UPDATE/);
    const l = read('0304_control_risk_links.sql');
    expect(l).toMatch(/PRIMARY KEY \(control_id, risk_id\)/);
    expect(l).not.toMatch(/GRANT[^;]*UPDATE/);
  });
  it('audyt: zamkniecie ustalenia i raport koncowy wymagaja osoby (CHECK)', () => {
    expect(read('0306_ia_findings.sql')).toMatch(/CHECK \(\(status = 'closed'\) = \(closed_by IS NOT NULL\)\)/);
    const r = read('0308_ia_reports.sql');
    expect(r).toMatch(/CHECK \(\(status = 'final'\) = \(final_by IS NOT NULL\)\)/);
    expect(r).toMatch(/audit_id\s+uuid PRIMARY KEY/);
    expect(read('0305_ia_audits.sql')).toMatch(/UNIQUE INDEX ia_audits_title_date_uq/);
  });
  it('kolumny tekstowe na allowliscie', () => {
    for (const c of ['controls.title', 'controls.objective', 'controls.kind', 'controls.frequency', 'controls.status', 'control_tests.result', 'control_tests.evidence_ref', 'ia_audits.title', 'ia_audits.scope', 'ia_audits.status', 'ia_findings.title', 'ia_findings.severity', 'ia_findings.status', 'ia_actions.description', 'ia_actions.status', 'ia_reports.body', 'ia_reports.status']) {
      expect(ALLOWED_TEXT_COLUMNS).toContain(c);
    }
  });
});
