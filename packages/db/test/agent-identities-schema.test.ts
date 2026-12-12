import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { DEFAULT_DIR, listMigrationFiles } from '../src/index.js';

const read = (prefix: string) => {
  const f = listMigrationFiles().find((x) => x.startsWith(prefix));
  expect(f, `brak migracji ${prefix}`).toBeDefined();
  return readFileSync(join(DEFAULT_DIR, f!), 'utf8');
};

describe('migracja 0060_agent_identities (OIC-T01)', () => {
  it('ma numer 0060 (0043-0053 zajete przez M3)', () => {
    expect(listMigrationFiles()).toContain('0060_agent_identities.sql');
  });

  it('tozsamosc trzyma dane osobowe wylacznie jako referencje do pii_vault', () => {
    const sql = read('0060_');
    expect(sql).toMatch(/CREATE TABLE agent_identities/);
    for (const c of ['first_name_ref', 'last_name_ref', 'email_ref']) {
      expect(sql).toMatch(new RegExp(`${c}\\s+uuid NOT NULL REFERENCES pii_vault \\(id\\)`));
    }
    expect(sql).toMatch(/contacts_ref\s+uuid REFERENCES pii_vault \(id\)/);
    expect(sql).toMatch(/subject_id\s+uuid NOT NULL UNIQUE REFERENCES data_subjects \(id\)/);
    expect(sql).not.toMatch(/\b(first_name|last_name|email|phone)\s+text/);
  });

  it('wersje profilu: rosnaca wersja, unikalnosc i jedna aktywna wersja na tozsamosc', () => {
    const sql = read('0060_');
    expect(sql).toMatch(/CREATE TABLE agent_profile_versions/);
    expect(sql).toMatch(/UNIQUE \(identity_id, version\)/);
    expect(sql).toMatch(/CREATE UNIQUE INDEX agent_profile_versions_one_active\s+ON agent_profile_versions \(identity_id\) WHERE is_active/);
    expect(sql).toMatch(/CREATE INDEX agent_profile_versions_identity_idx/);
    expect(sql).toMatch(/NEW\.version <> /);
  });

  it('wersje sa niezmienne: brak DELETE, UPDATE tylko is_active', () => {
    const sql = read('0060_');
    expect(sql).toMatch(/REVOKE DELETE, TRUNCATE ON agent_profile_versions/);
    expect(sql).toMatch(/GRANT UPDATE \(is_active\) ON agent_profile_versions TO app_rw/);
  });
});

describe('migracja 0061_agent_profile_style (OIC-T02)', () => {
  it('ma numer 0061 i osobna tabele stylu per wersja', () => {
    expect(listMigrationFiles()).toContain('0061_agent_profile_style.sql');
    const sql = read('0061_');
    expect(sql).toMatch(/CREATE TABLE agent_profile_style/);
    expect(sql).toMatch(/version_id\s+uuid PRIMARY KEY REFERENCES agent_profile_versions \(id\)/);
    for (const c of ['role_code', 'tone', 'traits', 'phrases', 'formality', 'avg_sentence_words']) {
      expect(sql).toMatch(new RegExp(`\\b${c}\\b`));
    }
  });

  it('role_code i tone sa wartosciami technicznymi z CHECK', () => {
    const sql = read('0061_');
    expect(sql).toMatch(/role_code\s+text NOT NULL CHECK \(role_code ~ /);
    expect(sql).toMatch(/tone\s+text NOT NULL CHECK \(tone IN \(/);
    expect(sql).toMatch(/formality\s+numeric\(3, 2\) NOT NULL CHECK \(formality BETWEEN 0 AND 1\)/);
  });
});

describe('migracja 0062_agent_photos (OIC-T03)', () => {
  it('ma numer 0062, unikalne id zadania Omniusa i obowiazkowa etykiete AI', () => {
    expect(listMigrationFiles()).toContain('0062_agent_photos.sql');
    const sql = read('0062_');
    expect(sql).toMatch(/CREATE TABLE agent_photos/);
    expect(sql).toMatch(/identity_id\s+uuid NOT NULL REFERENCES agent_identities \(id\)/);
    expect(sql).toMatch(/omnius_job_id\s+text NOT NULL UNIQUE/);
    expect(sql).toMatch(/ai_label\s+text NOT NULL DEFAULT 'ai_generated' CHECK \(ai_label = 'ai_generated'\)/);
    expect(sql).toMatch(/status IN \('requested', 'ready', 'failed', 'fallback'\)/);
  });

  it('ready wymaga zasobu i hasha, brak DELETE dla app_rw', () => {
    const sql = read('0062_');
    expect(sql).toMatch(/status <> 'ready' OR \(asset_ref IS NOT NULL AND asset_sha256 IS NOT NULL/);
    expect(sql).toMatch(/REVOKE DELETE, TRUNCATE ON agent_photos FROM app_rw/);
  });
});
