import { describe, expect, it } from 'vitest';
import {
  PROCEDURE_ENTITY_RE, correctionToSignal, correctionsToSignals, loadCorrectionSignals, procedureEntity,
} from '../../src/procedures/correction-signals.js';
import { detectProposals } from '../../src/procedures/improvement.js';
import { RecordingPool } from '../documents/recording-pool.js';
import { PROC, V1, ev } from './sop-fakes.js';

const now = new Date('2026-12-01T10:00:00Z');
const row = (n: number, entity = procedureEntity(PROC, 2), reasonCode = 'tone') => ({
  id: ev(n), entity, reasonCode, at: new Date(now.getTime() - n * 3_600_000),
});

describe('adapter dziennika poprawek M4-T07 na SopSignal', () => {
  it('mapuje poprawke kroku procedury', () => {
    expect(correctionToSignal(row(1))).toEqual({
      eventId: ev(1), kind: 'human_correction', procedureId: PROC, stepNo: 2, changeCode: 'tone', at: row(1).at,
    });
  });

  it('pomija entity spoza procedur i niepoprawne', () => {
    for (const e of ['canvas:abc', `procedure:${PROC}`, `procedure:${PROC}:step:0`, 'procedure:zzz:step:1', `procedure:${PROC}:step:1;x`]) {
      expect(PROCEDURE_ENTITY_RE.test(e)).toBe(false);
      expect(correctionToSignal(row(1, e))).toBeNull();
    }
    expect(correctionsToSignals([row(1), row(2, 'canvas:abc')])).toHaveLength(1);
  });

  it('5 poprawek tego samego kroku i powodu daje propozycje przez detectProposals', () => {
    const rows = [1, 2, 3, 4, 5].map((n) => row(n));
    const out = detectProposals(correctionsToSignals(rows), now, new Map([[PROC, V1]]));
    expect(out).toHaveLength(1);
  });

  it('4 poprawki nie wyzwalaja propozycji', () => {
    const rows = [1, 2, 3, 4].map((n) => row(n));
    expect(detectProposals(correctionsToSignals(rows), now, new Map([[PROC, V1]]))).toEqual([]);
  });

  it('loadCorrectionSignals: zapytanie o okno i mapowanie wierszy', async () => {
    const pool = new RecordingPool(() => [
      { id: ev(1), entity: procedureEntity(PROC, 1), reason_code: 'facts', created_at: now.toISOString() },
      { id: ev(2), entity: 'procedure:inne', reason_code: 'facts', created_at: now },
    ]);
    const from = new Date(now.getTime() - 30 * 86_400_000);
    const out = await loadCorrectionSignals(pool, from, now);
    expect(pool.calls[0]!.params).toEqual([from, now]);
    expect(pool.texts()[0]).not.toMatch(/before_hash|after_hash/);
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ procedureId: PROC, stepNo: 1, changeCode: 'facts', at: now });
  });
});
