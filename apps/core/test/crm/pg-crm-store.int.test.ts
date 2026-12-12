// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgCrmStore } from '../../src/crm/store.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgCrmStore;
const NOW = '2026-12-01T10:00:00.000Z';
const HASH = 'a'.repeat(64);

// Kontakt wymaga wiersza pii_vault (dane osobowe tylko tam, CRM trzyma referencje).
async function piiFor(subjectId: string): Promise<string> {
  const keyId = randomUUID();
  await pool.query('INSERT INTO data_subjects (id) VALUES ($1) ON CONFLICT DO NOTHING', [subjectId]);
  await pool.query(`INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key) VALUES ($1, $2, 'kek-test', $3)`, [subjectId, keyId, Buffer.alloc(60, 1)]);
  const r = await pool.query(`INSERT INTO pii_vault (subject_id, key_id, field, ciphertext) VALUES ($1, $2, 'email', $3) RETURNING id`, [subjectId, keyId, Buffer.from('szyfrogram')]);
  return String(r.rows[0]['id']);
}

beforeAll(async () => {
  db = await createTestDb('w10-crm-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgCrmStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('PgCrmStore (Postgres)', () => {
  it('firma: idempotencja po nip_hash i po nazwie bez NIP, CHECK formatu hasha', async () => {
    const c1 = await store.upsertCompany({ name: 'Acme', nipHash: HASH, at: NOW });
    const c2 = await store.upsertCompany({ name: 'Acme Inna Nazwa', nipHash: HASH, at: NOW });
    expect(c2.id).toBe(c1.id);
    const n1 = await store.upsertCompany({ name: 'Bez NIP', nipHash: null, at: NOW });
    const n2 = await store.upsertCompany({ name: 'Bez NIP', nipHash: null, at: NOW });
    expect(n2.id).toBe(n1.id);
    expect((await store.getCompany(c1.id))?.name).toBe('Acme');
    await expect(store.upsertCompany({ name: 'Zly', nipHash: '1234567890', at: NOW })).rejects.toThrow();
  });

  it('kontakt: roundtrip, idempotencja (firma, podmiot), FK do pii_vault', async () => {
    const co = await store.upsertCompany({ name: 'Kontakty', nipHash: 'b'.repeat(64), at: NOW });
    const subject = randomUUID();
    const pii = await piiFor(subject);
    const k1 = await store.upsertContact({ companyId: co.id, subjectId: subject, piiRef: pii, at: NOW });
    const k2 = await store.upsertContact({ companyId: co.id, subjectId: subject, piiRef: pii, at: NOW });
    expect(k2.id).toBe(k1.id);
    expect((await store.getContact(k1.id))?.piiRef).toBe(pii);
    await expect(store.upsertContact({ companyId: co.id, subjectId: randomUUID(), piiRef: randomUUID(), at: NOW })).rejects.toThrow();
  });

  it('zgody: brak wpisu = brak zgody, wypis obowiazuje natychmiast, dziennik tylko dopisywany', async () => {
    const co = await store.upsertCompany({ name: 'Zgody', nipHash: 'c'.repeat(64), at: NOW });
    const subject = randomUUID();
    const k = await store.upsertContact({ companyId: co.id, subjectId: subject, piiRef: await piiFor(subject), at: NOW });
    expect(await store.consentState(k.id, 'marketing')).toBe(false);
    await store.appendConsent({ contactId: k.id, purpose: 'marketing', granted: true, at: NOW });
    expect(await store.consentState(k.id, 'marketing')).toBe(true);
    expect(await store.consentState(k.id, 'sales')).toBe(false);
    expect((await store.contactsWithConsent('marketing')).map((c) => c.contactId)).toContain(k.id);
    await store.appendConsent({ contactId: k.id, purpose: 'marketing', granted: false, at: NOW });
    expect(await store.consentState(k.id, 'marketing')).toBe(false);
    expect((await store.contactsWithConsent('marketing')).map((c) => c.contactId)).not.toContain(k.id);
    await expect(pool.query(`INSERT INTO crm_consents (contact_id, purpose, granted, at) VALUES ($1, 'inne', true, now())`, [k.id])).rejects.toThrow();
    const priv = await pool.query(`SELECT has_table_privilege('app_rw', 'crm_consents', 'UPDATE') u`);
    expect(priv.rows[0]['u']).toBe(false);
  });

  it('deal: idempotencja po kluczu, etap, jedna otwarta oferta, decyzja raz', async () => {
    const co = await store.upsertCompany({ name: 'Deale', nipHash: 'd'.repeat(64), at: NOW });
    const subject = randomUUID();
    const k = await store.upsertContact({ companyId: co.id, subjectId: subject, piiRef: await piiFor(subject), at: NOW });
    const d1 = await store.createDeal({ companyId: co.id, contactId: k.id, idempotencyKey: 'idem-1', at: NOW });
    expect(d1.created).toBe(true);
    const d2 = await store.createDeal({ companyId: co.id, contactId: k.id, idempotencyKey: 'idem-1', at: NOW });
    expect(d2.created).toBe(false);
    expect(d2.deal.id).toBe(d1.deal.id);
    await store.setStage(d1.deal.id, 'qualified');
    expect((await store.getDeal(d1.deal.id))?.stage).toBe('qualified');

    const o1 = await store.createOffer({ dealId: d1.deal.id, body: 'Oferta', at: NOW });
    expect(o1.created).toBe(true);
    const o2 = await store.createOffer({ dealId: d1.deal.id, body: 'Druga', at: NOW });
    expect(o2.created).toBe(false);
    expect(o2.offer.id).toBe(o1.offer.id);
    const approver = randomUUID();
    expect(await store.transitionOffer(o1.offer.id, 'awaiting_approval', 'approved', { by: approver, at: NOW })).toBe(true);
    expect(await store.transitionOffer(o1.offer.id, 'awaiting_approval', 'rejected', { by: approver, at: NOW })).toBe(false);
    expect((await store.getOffer(o1.offer.id))?.decidedBy).toBe(approver);
  });

  it('eraseSubject: kasuje kontakty, deale, zgody i oferty podmiotu (RODO), nie rusza innych', async () => {
    const co = await store.upsertCompany({ name: 'Erase', nipHash: 'e'.repeat(64), at: NOW });
    const s1 = randomUUID();
    const s2 = randomUUID();
    const k1 = await store.upsertContact({ companyId: co.id, subjectId: s1, piiRef: await piiFor(s1), at: NOW });
    const k2 = await store.upsertContact({ companyId: co.id, subjectId: s2, piiRef: await piiFor(s2), at: NOW });
    const deal = await store.createDeal({ companyId: co.id, contactId: k1.id, idempotencyKey: 'erase-1', at: NOW });
    await store.createOffer({ dealId: deal.deal.id, body: 'x', at: NOW });
    await store.appendConsent({ contactId: k1.id, purpose: 'sales', granted: true, at: NOW });
    expect(await store.eraseSubject(s1)).toBe(1);
    expect(await store.getContact(k1.id)).toBeNull();
    expect(await store.getDeal(deal.deal.id)).toBeNull();
    const left = await pool.query(`SELECT (SELECT count(*) FROM crm_consents WHERE contact_id = $1)::int c, (SELECT count(*) FROM crm_offer_drafts WHERE deal_id = $2)::int o`, [k1.id, deal.deal.id]);
    expect(left.rows[0]).toEqual({ c: 0, o: 0 });
    expect(await store.getContact(k2.id)).not.toBeNull();
    expect(await store.eraseSubject(s1)).toBe(0);
  });
});
