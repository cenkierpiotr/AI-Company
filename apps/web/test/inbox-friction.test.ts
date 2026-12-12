import { describe, expect, it } from 'vitest';
import { buildDecisionBody } from '../src/inbox/decision.js';
import { formatPercent, frictionHint, frictionState } from '../src/inbox/friction.js';

const crit = { min_dwell_ms: 3000, required_sections: 2 };

describe('frictionState', () => {
  it('blokuje do otwarcia sekcji i upływu czasu', () => {
    expect(frictionState(crit, 0, 0)).toEqual({ ready: false, missingSections: 2, remainingMs: 3000 });
    expect(frictionState(crit, 2, 1000).remainingMs).toBe(2000);
    expect(frictionState(crit, 2, 3000).ready).toBe(true);
  });
  it('rutyna bez tarcia jest od razu gotowa', () => {
    expect(frictionState({ min_dwell_ms: 0, required_sections: 0 }, 0, 0).ready).toBe(true);
  });
  it('podpowiedź po polsku', () => {
    expect(frictionHint(frictionState(crit, 1, 1000))).toBe('Przed zatwierdzeniem: otwórz jeszcze sekcje: 1, poczekaj 2 s.');
    expect(frictionHint(frictionState(crit, 2, 3000))).toBe('');
  });
});

describe('buildDecisionBody z tarciem', () => {
  it('dodaje expanded_sections i reason tylko gdy podane', () => {
    expect(buildDecisionBody({ kind: 'approve', expandedSections: 2, reason: ' seria ' })).toEqual({ decision: 'approve', expanded_sections: 2, reason: 'seria' });
    expect(buildDecisionBody({ kind: 'approve', expandedSections: 0 })).toEqual({ decision: 'approve' });
  });
});

describe('formatPercent', () => {
  it('formatuje i obsługuje brak danych', () => {
    expect(formatPercent(0.5)).toBe('50%');
    expect(formatPercent(null)).toBe('brak danych');
  });
});
