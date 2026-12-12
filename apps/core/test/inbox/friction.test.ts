import { describe, expect, it } from 'vitest';
import {
  BURST_THRESHOLD,
  BURST_WINDOW_MS,
  CRITICAL_MIN_DWELL_MS,
  CRITICAL_REQUIRED_SECTIONS,
  burstNeedsReason,
  checkFriction,
  frictionFor,
  shouldAuditSample,
} from '../../src/inbox/friction.js';

describe('frictionFor', () => {
  it('critical wymaga 2 sekcji i 3 s', () => {
    expect(frictionFor({ zone: 'critical', auditSample: false })).toEqual({ min_dwell_ms: CRITICAL_MIN_DWELL_MS, required_sections: CRITICAL_REQUIRED_SECTIONS });
    expect(CRITICAL_MIN_DWELL_MS).toBe(3000);
    expect(CRITICAL_REQUIRED_SECTIONS).toBe(2);
  });
  it('próbka audytowa dostaje pełną weryfikację jak critical', () => {
    expect(frictionFor({ zone: 'routine', auditSample: true }).required_sections).toBe(2);
  });
  it('zwykła rutyna i attention bez tarcia', () => {
    expect(frictionFor({ zone: 'routine', auditSample: false })).toEqual({ min_dwell_ms: 0, required_sections: 0 });
    expect(frictionFor({ zone: 'attention', auditSample: false })).toEqual({ min_dwell_ms: 0, required_sections: 0 });
  });
});

describe('checkFriction', () => {
  const f = { min_dwell_ms: 3000, required_sections: 2 };
  it('zgłasza brak sekcji i za krótki czas', () => {
    expect(checkFriction(f, { expandedSections: 1, dwellMs: 1000 }).map((i) => i.field).sort()).toEqual(['dwell', 'expanded_sections']);
  });
  it('brak shown_at (null) traktowany jak zero czasu', () => {
    expect(checkFriction(f, { expandedSections: 2, dwellMs: null }).map((i) => i.field)).toEqual(['dwell']);
  });
  it('spełnione wymagania: brak problemów', () => {
    expect(checkFriction(f, { expandedSections: 2, dwellMs: 3000 })).toEqual([]);
  });
});

describe('burstNeedsReason', () => {
  const now = 1_000_000;
  it('poniżej progu nie wymaga powodu', () => {
    const ts = Array.from({ length: BURST_THRESHOLD - 1 }, (_, i) => now - i * 1000);
    expect(burstNeedsReason(ts, now)).toBe(false);
  });
  it('seria w oknie wymaga powodu', () => {
    const ts = Array.from({ length: BURST_THRESHOLD }, (_, i) => now - i * 1000);
    expect(burstNeedsReason(ts, now)).toBe(true);
  });
  it('stare decyzje poza oknem się nie liczą', () => {
    const ts = Array.from({ length: BURST_THRESHOLD }, (_, i) => now - BURST_WINDOW_MS - 1 - i);
    expect(burstNeedsReason(ts, now)).toBe(false);
  });
});

describe('shouldAuditSample (5 procent rutyny)', () => {
  it('tylko routine, próg 0.05', () => {
    expect(shouldAuditSample('routine', () => 0.049)).toBe(true);
    expect(shouldAuditSample('routine', () => 0.05)).toBe(false);
    expect(shouldAuditSample('critical', () => 0)).toBe(false);
    expect(shouldAuditSample('attention', () => 0)).toBe(false);
  });
});
