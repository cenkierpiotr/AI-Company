import { describe, expect, it } from 'vitest';
import { TaskStepPayloadSchema } from '../src/index.js';

const TASK = '22222222-2222-4222-8222-222222222222';

describe('TaskStepPayloadSchema (kontrakt evt.task.step)', () => {
  it('przyjmuje poprawny krok', () => {
    const r = TaskStepPayloadSchema.safeParse({ task_id: TASK, seq: 1, kind: 'tool_call', label: 'Odczyt statusu', tool: 'query_domain' });
    expect(r.success).toBe(true);
  });

  it('odrzuca pola spoza schematu, zły rodzaj, seq < 1 i za długą etykietę', () => {
    const ok = { task_id: TASK, seq: 1, kind: 'final', label: 'Koniec' };
    expect(TaskStepPayloadSchema.safeParse({ ...ok, extra: 1 }).success).toBe(false);
    expect(TaskStepPayloadSchema.safeParse({ ...ok, kind: 'nieznany' }).success).toBe(false);
    expect(TaskStepPayloadSchema.safeParse({ ...ok, seq: 0 }).success).toBe(false);
    expect(TaskStepPayloadSchema.safeParse({ ...ok, label: 'x'.repeat(201) }).success).toBe(false);
    expect(TaskStepPayloadSchema.safeParse({ ...ok, task_id: 'nie-uuid' }).success).toBe(false);
  });
});
