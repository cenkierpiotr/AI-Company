import { describe, expect, it } from 'vitest';
import { FakeLlmGateway, LlmActionSchema } from '../src/index.js';

const req = { taskId: 't', history: [] };

describe('FakeLlmGateway', () => {
  it('zwraca skryptowane odpowiedzi po kolei jako JSON', async () => {
    const g = new FakeLlmGateway([
      { kind: 'tool_call', tool: 'query_domain', args: { name: 'x' } },
      { kind: 'final', text: 'Gotowe' },
    ]);
    expect(JSON.parse(await g.complete(req))).toEqual({ kind: 'tool_call', tool: 'query_domain', args: { name: 'x' } });
    expect(JSON.parse(await g.complete(req))).toEqual({ kind: 'final', text: 'Gotowe' });
    expect(g.requests).toHaveLength(2);
  });

  it('po wyczerpaniu skryptu rzuca czytelny błąd (test nie zapętla się)', async () => {
    const g = new FakeLlmGateway([]);
    await expect(g.complete(req)).rejects.toThrow(/skrypt/);
  });

  it('LlmActionSchema jest ścisły', () => {
    expect(LlmActionSchema.safeParse({ kind: 'final', text: 'ok' }).success).toBe(true);
    expect(LlmActionSchema.safeParse({ kind: 'final', text: 'ok', extra: 1 }).success).toBe(false);
    expect(LlmActionSchema.safeParse({ kind: 'tool_call', tool: 'x' }).success).toBe(false);
    expect(LlmActionSchema.safeParse({ kind: 'inne' }).success).toBe(false);
  });
});
