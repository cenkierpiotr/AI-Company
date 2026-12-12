// Wymaga Postgresa (ACOS_TEST_DATABASE_URL). Uruchamiac z --no-file-parallelism.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FeatureSettingsService } from '../../src/settings/feature-service.js';
import { PgFeatureStore } from '../../src/settings/feature-store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let adminId: string;

beforeAll(async () => {
  db = await createTestDb('feature-settings-int', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  const p = await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`);
  const u = await pool.query(`INSERT INTO user_accounts (person_id, login, role) VALUES ($1, 'feat-admin', 'admin') RETURNING id`, [p.rows[0].id]);
  adminId = u.rows[0].id as string;
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const mk = (ttlMs = 0) => {
  const audit = new FakeAuditSink();
  return { audit, svc: new FeatureSettingsService(new PgFeatureStore(pool), audit, new FakeClock(new Date('2026-12-09T10:00:00Z')), { ttlMs }) };
};

describe('feature_settings na Postgresie', () => {
  it('swieza baza: zadnego wiersza, wszystko OFF', async () => {
    const { svc } = mk();
    expect((await pool.query('SELECT count(*)::int c FROM feature_settings')).rows[0].c).toBe(0);
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
    expect(await svc.isEnabled('alert_email')).toBe(false);
  });

  it('set: upsert, updated_by, audyt dolaczony do transakcji (klient pg)', async () => {
    const { svc, audit } = mk();
    await svc.set('alert_email', { enabled: true, config: { address: 'a@b.pl', smtp_host: 'smtp.x.pl:587' } }, adminId);
    const { rows } = await pool.query(`SELECT enabled, config, updated_by FROM feature_settings WHERE key = 'alert_email'`);
    expect(rows[0]).toMatchObject({ enabled: true, config: { address: 'a@b.pl' }, updated_by: adminId });
    expect(audit.entries).toHaveLength(1);
    await svc.set('alert_email', { enabled: false, config: {} }, adminId);
    expect(await svc.isEnabled('alert_email')).toBe(false);
    expect((await pool.query('SELECT count(*)::int c FROM feature_settings')).rows[0].c).toBe(1);
  });

  it('blad audytu cofa zapis (ta sama transakcja)', async () => {
    const svc = new FeatureSettingsService(new PgFeatureStore(pool), { append: async () => { throw new Error('audyt padl'); } }, new FakeClock(new Date()), { ttlMs: 0 });
    await expect(svc.set('auto_accreditation', { enabled: true, config: {} }, adminId)).rejects.toThrow(/audyt/);
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
  });

  it('aktor spoza user_accounts: updated_by = NULL zamiast bledu FK', async () => {
    const { svc } = mk();
    await svc.set('offsite_backup', { enabled: true, config: { remote: 's3:b/x' } }, '99999999-9999-4999-8999-999999999999');
    const { rows } = await pool.query(`SELECT updated_by FROM feature_settings WHERE key = 'offsite_backup'`);
    expect(rows[0].updated_by).toBeNull();
  });

  it('constraint: zly klucz i config nie-obiekt odrzucone', async () => {
    await expect(pool.query(`INSERT INTO feature_settings (key) VALUES ('Zly Klucz')`)).rejects.toThrow();
    await expect(pool.query(`INSERT INTO feature_settings (key, config) VALUES ('ok_key', '[]'::jsonb)`)).rejects.toThrow();
  });
});
