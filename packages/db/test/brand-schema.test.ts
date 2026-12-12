import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0031_brand.sql (bez Postgresa).
const FILE = '0031_brand.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0031_brand (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0031', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0031_'))).toEqual([FILE]);
  });
  it('brand_kits: logo tylko https i limit rozmiaru', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE brand_kits/i);
    expect(s).toMatch(/logo_url ~ '\^https:\/\/'/i);
    expect(s).toMatch(/logo_bytes BETWEEN 1 AND 524288/i);
  });
  it('szablony: cztery oczy, kompletna decyzja i nieusuwalny znacznik stopki AI w bazie', () => {
    const s = sql();
    expect(s).toMatch(/approved_by <> requested_by/i);
    expect(s).toMatch(/template_decision_complete/i);
    expect(s).toMatch(/template_ai_footer_required CHECK \(kind = 'signature' OR html LIKE '%\{\{ai_footer\}\}%'\)/i);
    expect(s).not.toMatch(/DELETE/i);
  });
});
