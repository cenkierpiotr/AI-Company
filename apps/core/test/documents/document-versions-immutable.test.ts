import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR } from '@acos/db';

// Test wersji dopisywanych bez Postgresa: weryfikuje tresc triggera, uprawnien oraz atrape repo.
// Pelny test na zywej bazie (UPDATE odrzucony przez trigger) uruchamia sie w CI z Postgresem.
const sql = readFileSync(join(DEFAULT_DIR, '0131_documents.sql'), 'utf8');

describe('document_versions jest tylko do dopisywania (kontrakt migracji)', () => {
  it('DELETE zawsze rzuca wyjatek w triggerze, a app_rw nie ma DELETE ani szerokiego UPDATE', () => {
    expect(sql).toMatch(/IF TG_OP = 'DELETE' THEN\s+RAISE EXCEPTION/);
    expect(sql).toMatch(/REVOKE DELETE ON document_versions/);
    expect(sql).toMatch(/REVOKE UPDATE ON document_versions, correspondence_register FROM app_rw/);
  });

  it('UPDATE tylko wypelnia podpis: kazda inna kolumna zablokowana, drugi podpis zablokowany', () => {
    for (const col of ['file_path', 'checksum_sha256', 'version_num', 'document_id', 'created_by_actor', 'created_at']) {
      expect(sql).toContain(`NEW.${col} IS DISTINCT FROM OLD.${col}`);
    }
    expect(sql).toMatch(/OLD\.signed_by_person_id IS NOT NULL OR OLD\.signature_blob_key IS NOT NULL/);
    expect(sql).toMatch(/podpisac moze wylacznie czlowiek/);
  });
});
