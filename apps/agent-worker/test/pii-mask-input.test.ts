import { describe, expect, it } from 'vitest';
import { FakeLlmGateway, Worker, residualPii } from '../src/index.js';
import { AGENT, DAY, MemoryTaskStore, NIGHT, RecordingSteps, ScriptedTools, clockAt, quietLogger, task } from './helpers.js';

describe('Worker: maskowanie PII przed wysłaniem do LLM', () => {
  it('historia przekazana do LLM nie zawiera e-maila ani PESEL z payloadu zadania', async () => {
    const store = new MemoryTaskStore();
    const llm = new FakeLlmGateway([{ kind: 'final', text: 'ok' }]);
    const worker = new Worker({
      store, llm, tools: new ScriptedTools({}), steps: new RecordingSteps(), clock: clockAt(DAY), logger: quietLogger([]),
      nightMode: async () => NIGHT, maxSteps: 3, agentId: AGENT, halt: async () => null,
    });
    store.queued.push(task({ payload: { note: 'Kontakt: jan.kowalski@example.com, PESEL 44051401359' } }));
    expect(await worker.tick()).toBe('processed');
    const sent = JSON.stringify(llm.requests[0]!.history);
    expect(sent).not.toContain('jan.kowalski@example.com');
    expect(sent).not.toContain('44051401359');
    expect(store.done).toHaveLength(1);
  });
});

describe('Worker: odporne maskowanie i fail-closed (zewnętrzny dostawca)', () => {
  const mk = (llm: FakeLlmGateway) => {
    const store = new MemoryTaskStore();
    const worker = new Worker({
      store, llm, tools: new ScriptedTools({}), steps: new RecordingSteps(), clock: clockAt(DAY), logger: quietLogger([]),
      nightMode: async () => NIGHT, maxSteps: 3, agentId: AGENT, halt: async () => null,
    });
    return { store, worker };
  };
  it('maskuje kartę (Luhn), IBAN z odstępami, PESEL z myślnikami, e-mail [at] i cyfry pełnej szerokości', async () => {
    const llm = new FakeLlmGateway([{ kind: 'final', text: 'ok' }]);
    const { store, worker } = mk(llm);
    store.queued.push(task({ payload: { note: 'karta 4111 1111 1111 1111; konto DE89 3704 0044 0532 0130 00; pesel 440-514-013-59; jan [at] example.com; ４４０５１４０１３５９' } }));
    expect(await worker.tick()).toBe('processed');
    const sent = JSON.stringify(llm.requests[0]!.history);
    for (const leak of ['4111', 'DE89', '440-514', '[at]', '４４０５', '44051401359']) expect(sent).not.toContain(leak);
  });
  it('residualPii: surowe dane wykryte, zamaskowane czyste', () => {
    expect(residualPii([{ role: 'user', content: 'PESEL 44051401359', taint: 'internal' }])).toContain('pesel');
    expect(residualPii([{ role: 'user', content: 'wszystko [PESEL] [EMAIL]', taint: 'internal' }])).toEqual([]);
    expect(residualPii([{ role: 'system', content: 'PESEL 44051401359', taint: 'trusted' }])).toEqual([]);
  });
  it('dostawca zewnętrzny: czyste zadanie przechodzi do LLM', async () => {
    const llm = Object.assign(new FakeLlmGateway([{ kind: 'final', text: 'ok' }]), { external: true });
    const { store, worker } = mk(llm);
    store.queued.push(task({ payload: { note: 'zwykły tekst, PESEL 44051401359' } }));
    expect(await worker.tick()).toBe('processed');
    expect(llm.requests).toHaveLength(1);
    expect(JSON.stringify(llm.requests[0]!.history)).not.toContain('44051401359');
  });
});
