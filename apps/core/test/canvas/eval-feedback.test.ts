import { describe, expect, it } from 'vitest';
import {
  InMemoryEvalCorrectionStore,
  PromptChangeError,
  PromptChangeGate,
  hashText,
} from '../../src/canvas/eval-feedback.js';

describe('sprzezenie zwrotne weryfikatorow', () => {
  it('poprawka czlowieka trafia do eval_corrections jako hashe i kod powodu, bez tresci', () => {
    const store = new InMemoryEvalCorrectionStore();
    const row = store.record({ entity: 'leadgen.copy', before: 'Jan Kowalski jan@x.pl', after: 'Szanowni Panstwo', reasonCode: 'tone' });
    expect(row.beforeHash).toBe(hashText('Jan Kowalski jan@x.pl'));
    expect(row.afterHash).toBe(hashText('Szanowni Panstwo'));
    expect(row.usableForEval).toBe(true);
    expect(JSON.stringify(store.list())).not.toMatch(/Kowalski|jan@x\.pl|Szanowni/);
  });

  it('brak zmiany tresci nie jest poprawka; nieznany kod powodu odrzucony', () => {
    const store = new InMemoryEvalCorrectionStore();
    expect(() => store.record({ entity: 'e', before: 'a', after: 'a', reasonCode: 'tone' })).toThrow();
    expect(() => store.record({ entity: 'e', before: 'a', after: 'b', reasonCode: 'zly kod' as never })).toThrow();
  });

  it('poprawka oznaczona jako nieuzyteczna nie wchodzi do zbioru ewaluacyjnego', () => {
    const store = new InMemoryEvalCorrectionStore();
    store.record({ entity: 'e', before: 'a', after: 'b', reasonCode: 'facts', usableForEval: false });
    store.record({ entity: 'e', before: 'a', after: 'c', reasonCode: 'facts' });
    expect(store.evalSet()).toHaveLength(1);
  });

  it('zmiana promptu produkcyjnego: bez zatwierdzenia i przebiegu regresji nie wchodzi, nigdy automatycznie', () => {
    const gate = new PromptChangeGate();
    const p = gate.propose({ promptId: 'copywriter', newHash: hashText('v2'), proposedBy: 'agent:verifier' });
    expect(p.status).toBe('proposed');
    expect(() => gate.activate(p.id)).toThrow(PromptChangeError);
    gate.recordRegression(p.id, { passed: true });
    expect(() => gate.activate(p.id)).toThrow(/zatwierdz/);
    gate.approve(p.id, { kind: 'human', id: 'admin1' });
    expect(gate.activate(p.id).status).toBe('active');
    expect(gate.activeHash('copywriter')).toBe(hashText('v2'));
  });

  it('agent nie moze zatwierdzic; nieudana regresja blokuje aktywacje', () => {
    const gate = new PromptChangeGate();
    const p = gate.propose({ promptId: 'copywriter', newHash: hashText('v3'), proposedBy: 'agent:verifier' });
    expect(() => gate.approve(p.id, { kind: 'agent', id: 'agent:verifier' })).toThrow(PromptChangeError);
    gate.approve(p.id, { kind: 'human', id: 'admin1' });
    gate.recordRegression(p.id, { passed: false });
    expect(() => gate.activate(p.id)).toThrow(/regres/);
    expect(gate.activeHash('copywriter')).toBeUndefined();
  });
});
