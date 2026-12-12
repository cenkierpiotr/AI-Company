import { describe, expect, it } from 'vitest';
import { reduce } from './engine';
import type { Scenario } from './types';

const sc: Scenario = {
  id: 't',
  title: 'Test',
  durationMs: 10000,
  agents: [{ id: 'a', name: 'Agent A', role: 'it', emoji: '🤖' }],
  events: [
    { t: 100, type: 'status', agent: 'a', status: 'working', note: 'start' },
    { t: 200, type: 'message', from: 'a', to: 'a', text: 'hej', channel: 'nats' },
    { t: 300, type: 'tool', agent: 'a', tool: 'x.run', args: '{}', durationMs: 50 },
    { t: 1000, type: 'draft', agent: 'a', title: 'T', body: 'abcdef', typingMsPerChar: 100 },
    { t: 2000, type: 'metric', key: 'k', value: 7 },
    { t: 2100, type: 'caption', text: 'Podpis' },
  ],
};

describe('reduce', () => {
  it('na początku wszyscy agenci są bezczynni', () => {
    const s = reduce(sc, 0);
    expect(s.agents['a']?.status).toBe('idle');
    expect(s.messages).toHaveLength(0);
  });

  it('stosuje zdarzenia do chwili now', () => {
    const s = reduce(sc, 350);
    expect(s.agents['a']?.status).toBe('working');
    expect(s.agents['a']?.note).toBe('start');
    expect(s.messages).toHaveLength(1);
    expect(s.tools).toHaveLength(1);
    expect(s.agents['a']?.lastTool).toBe('x.run');
    expect(s.draft).toBeUndefined();
  });

  it('draft.shown wynika z typingMsPerChar', () => {
    expect(reduce(sc, 1000).draft?.shown).toBe('');
    expect(reduce(sc, 1250).draft?.shown).toBe('ab');
    expect(reduce(sc, 5000).draft?.shown).toBe('abcdef');
  });

  it('metryki i napisy', () => {
    const s = reduce(sc, 2200);
    expect(s.metrics['k']).toBe(7);
    expect(s.caption).toBe('Podpis');
  });

  it('jest deterministyczna', () => {
    expect(reduce(sc, 1234)).toEqual(reduce(sc, 1234));
  });
});
