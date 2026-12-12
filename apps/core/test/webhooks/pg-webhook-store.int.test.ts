// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgWebhookStore } from '../../src/webhooks/store.js';
import type { Delivery, Subscription } from '../../src/webhooks/types.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let store: PgWebhookStore;
const A = 'a0000000-0000-4000-8000-000000000001';
const B = 'b0000000-0000-4000-8000-000000000002';
const NOW = '2026-12-01T10:00:00.000Z';

beforeAll(async () => {
  db = await createTestDb('w10-webhook-store', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  store = new PgWebhookStore(pool);
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const sub = (url: string, event = 'invoice.created'): Subscription => ({ id: randomUUID(), event, url, status: 'pending', createdBy: A, approvedBy: null, createdAt: NOW, approvedAt: null });
const del = (subscriptionId: string, eventId: string, next = NOW): Delivery => ({
  id: randomUUID(), subscriptionId, event: 'invoice.created', eventId, body: '{"a":1}', status: 'queued', attempts: 0, nextAttemptAt: next, lastError: null, createdAt: NOW, deliveredAt: null, deadAt: null,
});

describe('PgWebhookStore (Postgres)', () => {
  it('subskrypcja: roundtrip, idempotencja po (event, url), CHECK https', async () => {
    const s = sub('https://example.com/h1');
    expect((await store.insertSubscription(s)).created).toBe(true);
    const dup = await store.insertSubscription(sub('https://example.com/h1'));
    expect(dup.created).toBe(false);
    expect(dup.item.id).toBe(s.id);
    expect((await store.getSubscription(s.id))?.url).toBe(s.url);
    await expect(store.insertSubscription(sub('http://example.com/plain'))).rejects.toThrow();
  });

  it('aktywacja: tylko inny czlowiek niz autor, przejscie tylko z dozwolonego statusu', async () => {
    const s = sub('https://example.com/h2');
    await store.insertSubscription(s);
    await expect(store.transitionSubscription(s.id, ['pending'], { status: 'active', approvedBy: A, approvedAt: NOW })).rejects.toThrow();
    await expect(store.transitionSubscription(s.id, ['pending'], { status: 'active' })).rejects.toThrow();
    const ok = await store.transitionSubscription(s.id, ['pending'], { status: 'active', approvedBy: B, approvedAt: NOW });
    expect(ok?.status).toBe('active');
    expect(await store.transitionSubscription(s.id, ['pending'], { status: 'disabled' })).toBeUndefined();
    expect((await store.listSubscriptions('active')).map((x) => x.id)).toContain(s.id);
  });

  it('wylaczona subskrypcja zwalnia (event, url) pod nowa', async () => {
    const s = sub('https://example.com/h3');
    await store.insertSubscription(s);
    await store.transitionSubscription(s.id, ['pending'], { status: 'disabled' });
    expect((await store.insertSubscription(sub('https://example.com/h3'))).created).toBe(true);
  });

  it('dostawa: idempotencja po (subscription, eventId), listDue, przejscia i CHECK', async () => {
    const s = sub('https://example.com/h4');
    await store.insertSubscription(s);
    const d = del(s.id, 'evt-1');
    expect((await store.insertDelivery(d)).created).toBe(true);
    const dup = await store.insertDelivery(del(s.id, 'evt-1'));
    expect(dup.created).toBe(false);
    expect(dup.item.id).toBe(d.id);
    await store.insertDelivery(del(s.id, 'evt-future', '2027-01-01T00:00:00.000Z'));
    const due = await store.listDue('2026-12-02T00:00:00.000Z', 10);
    expect(due.map((x) => x.eventId)).toEqual(['evt-1']);
    const tried = await store.transitionDelivery(d.id, ['queued'], { attempts: 1, lastError: 'HTTP 500', nextAttemptAt: '2026-12-02T00:10:00.000Z' });
    expect(tried?.attempts).toBe(1);
    await expect(store.transitionDelivery(d.id, ['queued'], { status: 'delivered' })).rejects.toThrow();
    expect((await store.transitionDelivery(d.id, ['queued'], { status: 'delivered', deliveredAt: NOW }))?.status).toBe('delivered');
    expect(await store.transitionDelivery(d.id, ['queued'], { status: 'dead', deadAt: NOW })).toBeUndefined();
    expect((await store.listDeliveries('delivered')).map((x) => x.id)).toContain(d.id);
  });

  it('uprawnienia: app_rw bez DELETE/TRUNCATE (slad dostaw jest dowodem)', async () => {
    const { rows } = await pool.query(
      `SELECT t, has_table_privilege('app_rw', t, 'DELETE') d, has_table_privilege('app_rw', t, 'TRUNCATE') tr, has_table_privilege('app_rw', t, 'INSERT') i
       FROM unnest(ARRAY['webhook_subscriptions', 'webhook_deliveries']) t`,
    );
    for (const r of rows) expect([r['d'], r['tr'], r['i']]).toEqual([false, false, true]);
    const col = await pool.query(`SELECT has_column_privilege('app_rw', 'webhook_deliveries', 'body', 'UPDATE') b, has_column_privilege('app_rw', 'webhook_subscriptions', 'url', 'UPDATE') u`);
    expect(col.rows[0]).toEqual({ b: false, u: false });
  });

  it('claimDue: rownolegli workerzy nie biora tej samej dostawy (SKIP LOCKED), lease chroni, app_rw nie ma DELETE', async () => {
    const sb = sub('https://example.com/claim', 'claim.test');
    await store.insertSubscription(sb);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const d = del(sb.id, `claim-${i}`);
      ids.push(d.id);
      await store.insertDelivery(d);
    }
    const lease = '2026-12-01T10:05:00.000Z';
    const batches = await Promise.all(Array.from({ length: 4 }, () => store.claimDue(NOW, lease, 5)));
    const got = batches.flat().map((d) => d.id).filter((id) => ids.includes(id));
    expect(new Set(got).size).toBe(got.length);
    expect(got).toHaveLength(12);
    expect((await store.claimDue(NOW, lease, 50)).filter((d) => ids.includes(d.id))).toHaveLength(0);
    expect((await store.claimDue('2026-12-01T10:06:00.000Z', '2026-12-01T10:11:00.000Z', 50)).filter((d) => ids.includes(d.id))).toHaveLength(12);
  });
});
