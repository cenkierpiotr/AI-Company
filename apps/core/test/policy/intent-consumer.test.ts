import { describe, expect, it, vi } from 'vitest';

vi.mock('@acos/contracts', async (orig) => ({
  ...(await orig<Record<string, unknown>>()),
  parseEnvelope: (r: unknown) => {
    if (!r || typeof r !== 'object' || !('id' in r)) throw new Error('bad');
    return r as never;
  },
}));

import { IntentConsumer, type EngineLike, type IntentMsg, type IntentSource } from '../../src/policy/intent-consumer.js';

interface Tracked extends IntentMsg {
  acked: boolean;
  naked: number | undefined | 'no';
  termed: string | undefined | 'no';
}

function msg(subject: string, data: unknown, redeliveryCount = 0): Tracked {
  const m: Tracked = {
    subject,
    data: new TextEncoder().encode(typeof data === 'string' ? data : JSON.stringify(data)),
    redeliveryCount,
    acked: false,
    naked: 'no',
    termed: 'no',
    ack: () => void (m.acked = true),
    nak: (d) => void (m.naked = d),
    term: (r) => void (m.termed = r),
  };
  return m;
}

function source(msgs: Tracked[]): IntentSource & { stopped: boolean } {
  const s = {
    stopped: false,
    messages: () =>
      (async function* () {
        for (const m of msgs) yield m;
      })(),
    stop: async () => void (s.stopped = true),
  };
  return s;
}

const env = (id: string) => ({ id, type: 'x' });
const logger = () => ({ warn: vi.fn(), error: vi.fn() });
const drafted = async (e: { id: string }) => ({ status: 'drafted', intentId: e.id }) as never;

describe('IntentConsumer', () => {
  it('ack po udanej decyzji, takze dla rejected/duplicate', async () => {
    const a = msg('intent.task.propose', env('1'));
    const b = msg('intent.task.propose', env('2'));
    const engine: EngineLike = {
      decide: async (e) =>
        (e.id === '1' ? { status: 'drafted', intentId: '1' } : { status: 'rejected', intentId: '2', rule: 'duplicate' }) as never,
    };
    const src = source([a, b]);
    await new IntentConsumer({ source: src, engine, logger: logger() }).run();
    expect(a.acked && b.acked).toBe(true);
    expect(src.stopped).toBe(true);
  });

  it('niepoprawny JSON: term bez wywolania silnika', async () => {
    const m = msg('intent.task.propose', '{zle');
    const decide = vi.fn();
    await new IntentConsumer({ source: source([m]), engine: { decide }, logger: logger() }).run();
    expect(m.termed).toBe('invalid-envelope');
    expect(m.acked).toBe(false);
    expect(decide).not.toHaveBeenCalled();
  });

  it('temat spoza intent.*: term', async () => {
    const m = msg('cmd.x', env('1'));
    const decide = vi.fn();
    await new IntentConsumer({ source: source([m]), engine: { decide }, logger: logger() }).run();
    expect(m.termed).toBe('wrong-subject');
    expect(decide).not.toHaveBeenCalled();
  });

  it('ta sama koperta dwa razy: silnik raz, oba ack', async () => {
    const a = msg('intent.task.propose', env('same'));
    const b = msg('intent.task.propose', env('same'));
    const decide = vi.fn(drafted);
    await new IntentConsumer({ source: source([a, b]), engine: { decide }, logger: logger() }).run();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(a.acked && b.acked).toBe(true);
  });

  it('blad silnika: nak z opoznieniem, po limicie term, petla trwa', async () => {
    const a = msg('intent.task.propose', env('f'), 0);
    const b = msg('intent.task.propose', env('f'), 2);
    const c = msg('intent.task.propose', env('ok'));
    const l = logger();
    const engine: EngineLike = {
      decide: async (e) => {
        if (e.id === 'f') throw new Error('infra');
        return { status: 'drafted', intentId: e.id } as never;
      },
    };
    await new IntentConsumer({ source: source([a, b, c]), engine, logger: l, maxRedeliveries: 3, retryDelayMs: 7500 }).run();
    expect(a.naked).toBe(7500);
    expect(a.termed).toBe('no');
    expect(b.termed).toBe('max-redeliveries');
    expect(l.error).toHaveBeenCalled();
    expect(c.acked).toBe(true);
  });
});

describe('IntentConsumer: stop i adapter NATS', () => {
  it('stop() przerywa petle po biezacej wiadomosci i zatrzymuje zrodlo', async () => {
    const a = msg('intent.task.propose', env('s1'));
    const b = msg('intent.task.propose', env('s2'));
    const src = source([a, b]);
    const consumer = new IntentConsumer({
      source: src,
      engine: {
        decide: async (e) => {
          consumer.stop();
          return { status: 'drafted', intentId: e.id } as never;
        },
      },
      logger: logger(),
    });
    await consumer.run();
    expect(a.acked).toBe(true);
    expect(b.acked).toBe(false);
    expect(src.stopped).toBe(true);
  });

  it('konsument nie ma zadnej zaleznosci do publikacji: engine dostaje tylko koperte', async () => {
    const m = msg('intent.mail.send', env('p1'));
    const decide = vi.fn(drafted);
    await new IntentConsumer({ source: source([m]), engine: { decide }, logger: logger() }).run();
    expect(decide).toHaveBeenCalledTimes(1);
    expect(Object.keys(decide.mock.calls[0] ?? [])).toEqual(['0']);
  });

  it('createNatsIntentSource: durable policy-engine, explicit ack, filtr intent.>', async () => {
    const { createNatsIntentSource } = await import('../../src/policy/intent-consumer.js');
    const add = vi.fn(async () => ({}));
    const get = vi.fn(async () => ({ consume: async () => (async function* () {})() }));
    const src = await createNatsIntentSource(
      { consumers: { get } } as never,
      { consumers: { add } } as never,
    );
    const [stream, cfg] = add.mock.calls[0] as unknown as [string, Record<string, unknown>];
    expect(stream).toBe('INTENT');
    expect(cfg).toMatchObject({ durable_name: 'policy-engine', filter_subject: 'intent.>', max_deliver: 5 });
    expect(get).toHaveBeenCalledWith('INTENT', 'policy-engine');
    await src.stop();
  });
});
