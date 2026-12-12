import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

// Test strukturalny migracji 0131_documents.sql (bez Postgresa).
const FILE = '0131_documents.sql';
const sql = (): string => readFileSync(join(DEFAULT_DIR, FILE), 'utf8').replace(/\s+/g, ' ');

describe('migracja 0131_documents (strukturalnie)', () => {
  it('istnieje i jest jedyna z numerem 0131', () => {
    const names = listMigrationFiles().map((f) => f.split('/').pop() ?? f);
    expect(names.filter((n) => n.startsWith('0131_'))).toEqual([FILE]);
  });

  it('documents: statusy, unikalny numer, wlasciciel z people', () => {
    const s = sql();
    expect(s).toMatch(/CREATE TABLE documents/i);
    expect(s).toMatch(/status IN \('draft', 'in_review', 'approved', 'archived'\)/i);
    expect(s).toMatch(/number text NOT NULL UNIQUE/i);
    expect(s).toMatch(/owner_person_id uuid NOT NULL REFERENCES people \(id\)/i);
  });

  it('document_versions: unikalna wersja, sha256, para podpisu, trigger tylko do dopisywania', () => {
    const s = sql();
    expect(s).toMatch(/UNIQUE \(document_id, version_num\)/i);
    expect(s).toMatch(/checksum_sha256 text NOT NULL CHECK \(checksum_sha256 ~ '\^\[0-9a-f\]\{64\}\$'\)/i);
    expect(s).toMatch(/document_versions_signature_pair/i);
    expect(s).toMatch(/BEFORE UPDATE ON document_versions/i);
    expect(s).toMatch(/BEFORE DELETE ON document_versions/i);
    expect(s).toMatch(/REVOKE UPDATE ON document_versions, correspondence_register FROM app_rw/i);
    expect(s).toMatch(/GRANT UPDATE \(signed_by_person_id, signature_blob_key\) ON document_versions/i);
  });

  it('workflow: decyzja zawsze z czlowiekiem, jeden accountable', () => {
    const s = sql();
    expect(s).toMatch(/document_workflows_decision_complete/i);
    expect(s).toMatch(/status <> 'pending' AND decided_by_person_id IS NOT NULL/i);
    expect(s).toMatch(/people WHERE id = NEW\.decided_by_person_id AND kind = 'human'/i);
    expect(s).toMatch(/CREATE UNIQUE INDEX document_workflows_one_accountable_idx ON document_workflows \(document_id\) WHERE is_accountable/i);
  });

  it('korespondencja: kierunek in/out, brak DELETE dla app_rw', () => {
    const s = sql();
    expect(s).toMatch(/direction IN \('in', 'out'\)/i);
    expect(s).toMatch(/REVOKE DELETE ON document_versions, correspondence_register, documents FROM app_rw/i);
  });
});
