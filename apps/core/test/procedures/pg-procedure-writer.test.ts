import { describe, expect, it } from 'vitest';
import { PgProcedureVersionWriter } from '../../src/procedures/pg-procedure-writer.js';
import { RecordingPool } from '../documents/recording-pool.js';
import { H1, PROC, goodSteps } from './sop-fakes.js';

const at = new Date('2026-12-01T10:00:00Z');
const input = { procedureId: PROC, steps: goodSteps(), createdByActor: 'agent:sop-improvement', approvedByPersonId: H1, approvedAt: at };

function pool(): RecordingPool {
  return new RecordingPool((t) => {
    if (t.includes('FOR UPDATE')) return [{ id: PROC }];
    if (t.includes('MAX(version_num)')) return [{ next: '3' }];
    if (t.includes('INSERT INTO procedure_versions')) return [{ id: 'v3' }];
    if (t.includes('current_version_id FROM procedures')) return [{ current_version_id: 'v2' }];
    return [];
  });
}

describe('PgProcedureVersionWriter (atrapa puli)', () => {
  it('currentVersionId zwraca id lub null', async () => {
    expect(await new PgProcedureVersionWriter(pool()).currentVersionId(PROC)).toBe('v2');
    expect(await new PgProcedureVersionWriter(new RecordingPool(() => [{ current_version_id: null }])).currentVersionId(PROC)).toBeNull();
    expect(await new PgProcedureVersionWriter(new RecordingPool()).currentVersionId(PROC)).toBeNull();
  });

  it('createVersion: blokada, numer max+1, INSERT, przestawienie current w transakcji', async () => {
    const p = pool();
    const r = await new PgProcedureVersionWriter(p).createVersion(input);
    expect(r).toEqual({ versionId: 'v3' });
    const t = p.texts();
    expect(t[0]).toBe('BEGIN');
    expect(t[1]).toContain('FOR UPDATE');
    expect(t[2]).toContain('MAX(version_num)');
    expect(t[3]).toContain('INSERT INTO procedure_versions');
    expect(t[4]).toContain('UPDATE procedures SET current_version_id');
    expect(t[5]).toBe('COMMIT');
    const ins = p.calls[3]!.params;
    expect(ins[1]).toBe(3);
    expect(JSON.parse(ins[2] as string)).toEqual(input.steps);
    expect(ins.slice(3)).toEqual(['agent:sop-improvement', H1, at]);
    expect(p.calls[4]!.params).toEqual([PROC, 'v3']);
    expect(p.released).toBe(1);
  });

  it('brak procedury: blad i ROLLBACK, bez INSERT', async () => {
    const p = new RecordingPool();
    await expect(new PgProcedureVersionWriter(p).createVersion(input)).rejects.toThrow(/Brak procedury/);
    expect(p.texts().at(-1)).toBe('ROLLBACK');
    expect(p.texts().some((x) => x.includes('INSERT'))).toBe(false);
    expect(p.released).toBe(1);
  });

  it('blad INSERT cofa transakcje', async () => {
    const p = pool();
    p.failOn = 'INSERT INTO procedure_versions';
    await expect(new PgProcedureVersionWriter(p).createVersion(input)).rejects.toThrow('boom');
    expect(p.texts().at(-1)).toBe('ROLLBACK');
  });
});
