import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0029_handover.sql (bez Postgresa).
const FILE = '0029_handover.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0029_handover (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0029', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0029_'))).toEqual([FILE]);
  });

  it('handovers: klucze obce do people, from <> to, status i kompletna decyzja', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE handovers/i);
    expect(s).toMatch(/from_person uuid NOT NULL REFERENCES people \(id\)/i);
    expect(s).toMatch(/to_person uuid NOT NULL REFERENCES people \(id\)/i);
    expect(s).toMatch(/CHECK \(from_person <> to_person\)/i);
    expect(s).toMatch(/status IN \('pending', 'accepted', 'rejected', 'cancelled'\)/i);
    expect(s).toMatch(/handovers_decision_complete/i);
  });

  it('co najwyzej jeden oczekujacy handover na sprawe', () => {
    expect(sql()).toMatch(/CREATE UNIQUE INDEX handovers_one_pending_idx ON handovers \(case_ref\) WHERE status = 'pending'/i);
  });

  it('taint zachowany, uzasadnienie tylko przez pii_vault, brak DELETE', () => {
    const s = sql();
    expect(s).toMatch(/taint text NOT NULL DEFAULT 'untrusted' CHECK \(taint IN \('untrusted', 'internal', 'trusted'\)\)/i);
    expect(s).toMatch(/reason_pii_ref uuid REFERENCES pii_vault \(id\)/i);
    expect(s).not.toMatch(/DELETE/i);
  });
});
