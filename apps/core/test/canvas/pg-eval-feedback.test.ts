import { describe, expect, it } from 'vitest';
import { PromptChangeError, hashText } from '../../src/canvas/eval-feedback.js';
import { PgEvalCorrectionStore, PgPromptChangeGate } from '../../src/canvas/pg-eval-feedback.js';
import { FakeCanvasPool } from './fake-canvas-pool.js';

describe('PgEvalCorrectionStore', () => {
  it('poprawka trafia jako hashe i kod powodu, bez tresci', async () => {
    const pool = new FakeCanvasPool();
    const store = new PgEvalCorrectionStore(pool);
    const row = await store.record({ entity: 'leadgen.copy', before: 'Jan Kowalski jan@x.pl', after: 'Szanowni Panstwo', reasonCode: 'tone' });
    expect(row.beforeHash).toBe(hashText('Jan Kowalski jan@x.pl'));
    expect(row.usableForEval).toBe(true);
    expect(JSON.stringify(pool.corrections)).not.toMatch(/Kowalski|jan@x\.pl|Szanowni/);
  });

  it('brak zmiany i nieznany kod odrzucone; nieuzyteczne poza zbiorem eval', async () => {
    const store = new PgEvalCorrectionStore(new FakeCanvasPool());
    await expect(store.record({ entity: 'e', before: 'a', after: 'a', reasonCode: 'tone' })).rejects.toThrow();
    await expect(store.record({ entity: 'e', before: 'a', after: 'b', reasonCode: 'zly' as never })).rejects.toThrow();
    await store.record({ entity: 'e', before: 'a', after: 'b', reasonCode: 'facts', usableForEval: false });
    await store.record({ entity: 'e', before: 'a', after: 'c', reasonCode: 'facts' });
    expect(await store.list()).toHaveLength(2);
    expect(await store.evalSet()).toHaveLength(1);
  });
});

describe('PgPromptChangeGate', () => {
  it('aktywacja tylko po regresji i zatwierdzeniu czlowieka; agent nie zatwierdza', async () => {
    const gate = new PgPromptChangeGate(new FakeCanvasPool(), { now: () => new Date('2026-12-02T10:00:00Z') });
    const p = await gate.propose({ promptId: 'copywriter', newHash: hashText('v2'), proposedBy: 'agent:verifier' });
    expect(p.status).toBe('proposed');
    await expect(gate.activate(p.id)).rejects.toThrow(PromptChangeError);
    await gate.recordRegression(p.id, { passed: false });
    await expect(gate.activate(p.id)).rejects.toThrow(/nieudany/);
    await gate.recordRegression(p.id, { passed: true });
    await expect(gate.activate(p.id)).rejects.toThrow(/zatwierdz/);
    await expect(gate.approve(p.id, { kind: 'agent', id: 'a1' })).rejects.toThrow(PromptChangeError);
    await gate.approve(p.id, { kind: 'human', id: 'admin1' });
    expect(await gate.activeHash('copywriter')).toBeUndefined();
    expect((await gate.activate(p.id)).status).toBe('active');
    expect(await gate.activeHash('copywriter')).toBe(hashText('v2'));
  });

  it('brak zmiany: PromptChangeError', async () => {
    const gate = new PgPromptChangeGate(new FakeCanvasPool(), { now: () => new Date('2026-12-02T10:00:00Z') });
    await expect(gate.activate('00000000-0000-4000-8000-000000000000')).rejects.toThrow(PromptChangeError);
  });
});
