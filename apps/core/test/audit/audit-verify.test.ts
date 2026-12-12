import { InMemorySecretStore } from '@acos/crypto';
import { randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { verifyChain } from '../../src/audit/verify.js';
import { FakePool } from './fake-pool.js';

const actor = { kind: 'human' as const, id: randomUUID() };
let t = Date.parse('2026-11-30T10:00:00.000Z');
const clock = { now: () => new Date((t += 5)), nowMs: () => t };

describe('verifyChain', () => {
  let pool: FakePool;
  beforeEach(async () => {
    pool = new FakePool();
    const secrets = new InMemorySecretStore();
    await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
    const sink = new PgAuditSink({ pool, secrets, clock });
    for (let i = 0; i < 5; i++) await sink.append({ actor, action: `a.${i}`, meta: { task_id: `t${i}` } });
  });

  it('nienaruszony łańcuch jest poprawny', async () => {
    expect(await verifyChain(pool)).toEqual({ ok: true, checked: 5 });
  });
  it('pusty łańcuch jest poprawny', async () => {
    expect(await verifyChain(new FakePool())).toEqual({ ok: true, checked: 0 });
  });
  it('wykrywa zmianę meta, action, actor, ts, pii_ref i payload_hash w dowolnym wierszu', async () => {
    const mutations: Array<(r: (typeof pool.rows)[number]) => void> = [
      (r) => (r.meta = { task_id: 'zmienione' }),
      (r) => (r.action = 'a.zmiana'),
      (r) => (r.actor = randomUUID()),
      (r) => (r.ts = new Date(r.ts.getTime() + 1)),
      (r) => (r.pii_ref = randomUUID()),
      (r) => (r.payload_hash = 'f'.repeat(64)),
    ];
    for (const m of mutations) {
      const copy = new FakePool();
      copy.rows = pool.rows.map((r) => ({ ...r }));
      copy.head = { ...pool.head };
      m(copy.rows[2]!);
      expect(await verifyChain(copy)).toMatchObject({ ok: false, brokenAtSeq: 3 });
    }
  });
  it('wykrywa usunięcie wiersza ze środka', async () => {
    pool.rows.splice(2, 1);
    expect(await verifyChain(pool)).toMatchObject({ ok: false });
  });
  it('wykrywa obcięcie ogona względem audit_head', async () => {
    pool.rows.pop();
    expect(await verifyChain(pool)).toMatchObject({ ok: false, reason: expect.stringContaining('audit_head') });
  });
  it('wykrywa podmianę entry_hash razem z następnym prev_hash (przepisanie łańcucha)', async () => {
    pool.rows[1]!.entry_hash = 'e'.repeat(64);
    pool.rows[2]!.prev_hash = 'e'.repeat(64);
    expect(await verifyChain(pool)).toMatchObject({ ok: false, brokenAtSeq: 2 });
  });
  it('działa przy odczycie w paczkach', async () => {
    expect(await verifyChain(pool, { batchSize: 2 })).toEqual({ ok: true, checked: 5 });
  });
});
