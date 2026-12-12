import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { validateLlmOutput } from '../src/output.js';

const Schema = z.object({ action: z.string(), items: z.array(z.object({ id: z.number() })) });
const ctx = { correlation_id: 'c2' };

describe('validateLlmOutput', () => {
  it('przyjmuje zgodne wyjscie (tekst JSON lub obiekt)', () => {
    const r = validateLlmOutput(Schema, '{"action":"a","items":[{"id":1}]}', ctx);
    expect(r.ok && r.value).toEqual({ action: 'a', items: [{ id: 1 }] });
    expect(validateLlmOutput(Schema, { action: 'a', items: [] }, ctx).ok).toBe(true);
  });
  it('odrzuca dodatkowe pole na najwyzszym poziomie', () => {
    const r = validateLlmOutput(Schema, { action: 'a', items: [], extra: 1 }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('GUARDRAIL_BLOCKED');
      expect(r.error.field_errors?.[0]?.field).toBe('extra');
    }
  });
  it('odrzuca dodatkowe pole zagniezdzone', () => {
    const r = validateLlmOutput(Schema, { action: 'a', items: [{ id: 1, cmd: 'rm' }] }, ctx);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.field_errors?.[0]?.field).toBe('items.0.cmd');
  });
  it('odrzuca niepoprawny typ', () => {
    expect(validateLlmOutput(Schema, { action: 1, items: [] }, ctx).ok).toBe(false);
  });
  it('odrzuca niepoprawny JSON', () => {
    const r = validateLlmOutput(Schema, '{nie json', ctx);
    expect(r.ok).toBe(false);
  });
});
