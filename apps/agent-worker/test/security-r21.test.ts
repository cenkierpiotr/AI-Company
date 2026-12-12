import type { Pool } from 'pg';
import { describe, expect, it } from 'vitest';
import { PgTaskStore } from '../src/task-store.js';

describe('PgTaskStore complete/fail tylko dla state=running (R-21)', () => {
  it('complete i fail nie nadpisuja zadania po reclaimie', async () => {
    const sqls: string[] = [];
    const pool = { query: async (sql: string) => (sqls.push(sql), { rows: [], rowCount: 0 }) } as unknown as Pool;
    const s = new PgTaskStore(pool, 'a');
    await s.complete('t', 'x');
    await s.fail('t', 'y');
    expect(sqls).toHaveLength(2);
    for (const q of sqls) expect(q).toContain("AND state = 'running'");
  });
});
