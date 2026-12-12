import { describe, expect, it } from 'vitest';
import { checkProcessorGate } from '../../src/llm/processor-gate.js';

const signed = [{ provider: 'gemini' as const, dpa_signed_at: '2026-11-01T00:00:00Z' }];
const unsigned = [{ provider: 'gemini' as const, dpa_signed_at: null }];

describe('checkProcessorGate', () => {
  it('PII + dostawca bez DPA: PROCESSOR_NOT_AUTHORIZED', () => {
    let caught: unknown;
    try {
      checkProcessorGate({ provider: 'gemini', piiDetected: true, processors: unsigned });
    } catch (e) {
      caught = e;
    }
    expect((caught as { actionable?: { code: string } }).actionable?.code).toBe('PROCESSOR_NOT_AUTHORIZED');
  });

  it('PII + dostawca z DPA: przechodzi', () => {
    expect(() =>
      checkProcessorGate({ provider: 'gemini', piiDetected: true, processors: signed }),
    ).not.toThrow();
  });

  it('PII + Ollama (lokalny) bez wpisu: przechodzi', () => {
    expect(() =>
      checkProcessorGate({ provider: 'ollama', piiDetected: true, processors: [] }),
    ).not.toThrow();
  });

  it('bez PII + dostawca bez DPA: przechodzi', () => {
    expect(() =>
      checkProcessorGate({ provider: 'gemini', piiDetected: false, processors: unsigned }),
    ).not.toThrow();
  });
});
