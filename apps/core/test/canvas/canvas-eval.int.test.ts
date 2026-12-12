// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import { randomUUID } from 'node:crypto';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CanvasConflictError } from '../../src/canvas/canvas.js';
import { hashText } from '../../src/canvas/eval-feedback.js';
import { PgCanvasStore, type CanvasContentPort } from '../../src/canvas/pg-canvas.js';
import { PgEvalCorrectionStore, PgPromptChangeGate } from '../../src/canvas/pg-eval-feedback.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
const mem = new Map<string, Record<string, string>>();

// Tresc w tescie: rzeczywisty wiersz pii_vault (FK content_ref), pola w pamieci procesu.
const content: CanvasContentPort = {
  async put(fields) {
    const subject = randomUUID();
    const keyId = randomUUID();
    await pool.query(`INSERT INTO data_subjects (id) VALUES ($1)`, [subject]);
    await pool.query(
      `INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key) VALUES ($1, $2, 'kek-1', $3)`,
      [subject, keyId, Buffer.alloc(60)],
    );
    const v = await pool.query(
      `INSERT INTO pii_vault (subject_id, key_id, field, ciphertext) VALUES ($1, $2, 'canvas', $3) RETURNING id`,
      [subject, keyId, Buffer.from('x')],
    );
    const ref = v.rows[0].id as string;
    mem.set(ref, { ...fields });
    return ref;
  },
  async get(ref) {
    return { ...(mem.get(ref) ?? {}) };
  },
};

beforeAll(async () => {
  db = await createTestDb('m4-canvas-eval', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('Canvas i eval-feedback w Postgresie', () => {
  it('rownolegle edycje z tej samej wersji: dokladnie jedna przechodzi, druga 409', async () => {
    const store = new PgCanvasStore(pool, content, { now: () => new Date() });
    const id = `d-${randomUUID()}`;
    await store.create(id, { body: 'x' });
    const results = await Promise.allSettled([
      store.edit(id, { baseVersion: 1, editor: 'human:a', fields: { body: 'A' } }),
      store.edit(id, { baseVersion: 1, editor: 'agent:b', fields: { body: 'B' } }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const lost = results.find((r) => r.status === 'rejected') as PromiseRejectedResult;
    expect(lost.reason).toBeInstanceOf(CanvasConflictError);
    expect((await store.get(id)).version).toBe(2);
  });

  it('eval_corrections i prompt_changes: CHECK-i bazy pilnuja bramki', async () => {
    const corr = new PgEvalCorrectionStore(pool);
    await corr.record({ entity: 'leadgen.copy', before: 'a', after: 'b', reasonCode: 'tone' });
    expect(await corr.evalSet()).toHaveLength(1);
    await expect(pool.query(`INSERT INTO eval_corrections (entity, before_hash, after_hash, reason_code) VALUES ('e', 'zly', 'zly2', 'tone')`)).rejects.toThrow();
    const gate = new PgPromptChangeGate(pool, { now: () => new Date() });
    const c = await gate.propose({ promptId: 'copywriter', newHash: hashText('v2'), proposedBy: 'agent:verifier' });
    await expect(pool.query(`UPDATE prompt_changes SET status = 'active', activated_at = now() WHERE id = $1`, [c.id])).rejects.toThrow();
    await gate.recordRegression(c.id, { passed: true });
    await gate.approve(c.id, { kind: 'human', id: 'admin1' });
    await gate.activate(c.id);
    expect(await gate.activeHash('copywriter')).toBe(hashText('v2'));
  });
});
