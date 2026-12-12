import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { API_TOKEN_KEY_NAME, TokenService, bearerAuthenticator } from '../../src/auth/tokens.js';
import { InMemoryStepHub } from '../../src/api/step-source.js';
import { InMemoryTaskOwnership } from '../../src/mcp/task-ownership.js';
import { registerEventsStreamRoute, taskViewPolicy } from '../../src/api/events-stream.js';
import { buildApp } from '../../src/app.js';

// SSE wymaga prawdziwego strumienia (inject nie streamuje), więc test na realnym porcie.

const TASK = '22222222-2222-4222-8222-222222222222';
const OTHER = '33333333-3333-4333-8333-333333333333';
const AGENT = '11111111-1111-4111-8111-111111111111';

let port: number;
let hub: InMemoryStepHub;
let app: ReturnType<typeof buildApp>;
let human: string;
let svcOwner: string;
let svcOther: string;
const OTHER_AGENT = '44444444-4444-4444-8444-444444444444';

beforeAll(async () => {
  const secrets = new InMemorySecretStore();
  await secrets.set(API_TOKEN_KEY_NAME, Buffer.alloc(32, 7));
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const tokens = new TokenService({ secrets, clock });
  human = await tokens.sign({ person_id: 'p-1', role: 'viewer' }, 600);
  svcOwner = await tokens.sign({ agent_id: AGENT }, 600);
  svcOther = await tokens.sign({ agent_id: OTHER_AGENT }, 600);
  hub = new InMemoryStepHub();
  app = buildApp({
    checks: { postgres: async () => {}, nats: async () => {} },
    register: (a) => registerEventsStreamRoute(a, { authenticate: bearerAuthenticator(tokens), source: hub, maxStreamsPerIdentity: 3, canViewTask: taskViewPolicy(new InMemoryTaskOwnership({ [TASK]: AGENT, [OTHER]: AGENT })) }),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
});

afterAll(async () => {
  await app.close();
});

/** Otwiera strumień SSE i czyta ramki do momentu spełnienia warunku (timeout w ms). */
function openStream(url: string, headers: Record<string, string> = {}): {
  frames: Array<{ event: string; data: unknown }>;
  done: Promise<void>;
  close(): void;
} {
  const frames: Array<{ event: string; data: unknown }> = [];
  const ac = new AbortController();
  let resolveDone: () => void = () => undefined;
  const done = new Promise<void>((r) => (resolveDone = r));
  void (async () => {
    const res = await fetch(url, { headers, signal: ac.signal });
    const reader = res.body!.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buf += dec.decode(value, { stream: true });
      let idx: number;
      // SSE: ramki oddzielone podwójnym NL; parsujemy kompletne event+data.
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const raw = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        const ev = /^event: (.*)$/m.exec(raw)?.[1];
        const data = /^data: (.*)$/m.exec(raw)?.[1];
        if (data !== undefined) {
          frames.push({ event: ev ?? '', data: JSON.parse(data) as unknown });
          resolveDone();
        }
      }
    }
  })().catch(() => undefined);
  return { frames, done, close: () => ac.abort() };
}

const base = () => `http://127.0.0.1:${port}`;

describe('GET /api/v1/events/stream (SSE, evt.task.step)', () => {
  it('bez uwierzytelnienia zwraca 401 Actionable Error', async () => {
    const res = await fetch(`${base()}/api/v1/events/stream?task_id=${TASK}`);
    expect(res.status).toBe(401);
    expect(((await res.json()) as { code: string }).code).toBe('UNAUTHENTICATED');
  });

  it('F-07: agent obcego zadania dostaje 403, właściciel 200, nieistniejące zadanie 403', async () => {
    const get = (tok: string, t: string) => {
      const ac = new AbortController();
      return fetch(`${base()}/api/v1/events/stream?task_id=${t}`, { headers: { authorization: `Bearer ${tok}` }, signal: ac.signal }).then((r) => {
        ac.abort();
        return r.status;
      });
    };
    expect(await get(svcOther, TASK)).toBe(403);
    expect(await get(svcOwner, TASK)).toBe(200);
    expect(await get(human, '55555555-5555-4555-8555-555555555555')).toBe(403);
  });

  it('F-07: limit połączeń na tożsamość (4. strumień = 429), zwolnienie po zamknięciu', async () => {
    const mk = () => {
      const ac = new AbortController();
      return { ac, p: fetch(`${base()}/api/v1/events/stream?task_id=${OTHER}`, { headers: { authorization: `Bearer ${svcOwner}` }, signal: ac.signal }) };
    };
    const a = mk();
    const b = mk();
    const b2 = mk();
    expect((await a.p).status).toBe(200);
    expect((await b.p).status).toBe(200);
    expect((await b2.p).status).toBe(200);
    const c = mk();
    expect((await c.p).status).toBe(429);
    a.ac.abort();
    await new Promise((r) => setTimeout(r, 200));
    const d = mk();
    expect((await d.p).status).toBe(200);
    b.ac.abort();
    b2.ac.abort();
    d.ac.abort();
    await new Promise((r) => setTimeout(r, 100));
  });

  it('zły task_id (nie UUID) daje 400', async () => {
    const res = await fetch(`${base()}/api/v1/events/stream?task_id=not-a-uuid`, {
      headers: { authorization: `Bearer ${human}` },
    });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { code: string }).code).toBe('VALIDATION_FAILED');
  });

  it('brak task_id daje 400', async () => {
    const res = await fetch(`${base()}/api/v1/events/stream`, { headers: { authorization: `Bearer ${human}` } });
    expect(res.status).toBe(400);
  });

  it('dostarcza kroki dla wybranego task_id w < 2 s i filtruje inne zadania', async () => {
    const s = openStream(`${base()}/api/v1/events/stream?task_id=${TASK}`, { authorization: `Bearer ${human}` });
    try {
      // Czekamy na pierwszy dowolny frame zamiast na nagłówek: hub wysyła po subskrypcji.
      await Promise.race([
        s.done,
        new Promise((r) => setTimeout(r, 1500)),
      ]);
      const t0 = performance.now();
      const env = (over: Record<string, unknown> = {}) => ({
        id: `urn:uuid:${randomUUID()}`,
        instance: 'acme',
        spec_version: '1',
        schema_version: '1.0.0',
        type: 'evt.task.step',
        source: 'core.mcp',
        actor: { kind: 'agent', id: AGENT },
        intent_id: `urn:uuid:${randomUUID()}`,
        causation_depth: 0,
        correlation_id: `urn:uuid:${TASK}`,
        causation_id: `urn:uuid:${TASK}`,
        idempotency_key: `task-step:${TASK}:1`,
        ts: '2026-12-01T09:59:00.000Z',
        taint: { level: 'internal', sources: [`agent:${AGENT}`] },
        payload: { task_id: TASK, seq: 1, kind: 'tool_call', label: 'Odczyt danych' },
        ...over,
      });
      await hub.publish('evt.task.step', env({ payload: { task_id: OTHER, seq: 1, kind: 'tool_call', label: 'Inne' }, correlation_id: `urn:uuid:${OTHER}`, idempotency_key: `task-step:${OTHER}:1` }) as never);
      await hub.publish('evt.task.step', env() as never);
      await Promise.race([s.done, new Promise((r) => setTimeout(r, 1900))]);
      const latency = performance.now() - t0;
      expect(s.frames.length).toBeGreaterThanOrEqual(1);
      expect(latency).toBeLessThan(2000);
      const ours = s.frames.find((f) => (f.data as { payload?: { task_id?: string } }).payload?.task_id === TASK);
      expect(ours).toBeDefined();
      expect(ours?.event).toBe('task.step');
      expect(ours?.data).toMatchObject({ payload: { seq: 1, kind: 'tool_call', label: 'Odczyt danych' } });
      // Krok innego zadania nie przechodzi przez filtr.
      expect(s.frames.some((f) => (f.data as { payload?: { task_id?: string } }).payload?.task_id === OTHER)).toBe(false);
    } finally {
      s.close();
    }
  });

  it('nagłówki odpowiedzi to text/event-stream bez buforowania', async () => {
    const s = openStream(`${base()}/api/v1/events/stream?task_id=${TASK}`, { authorization: `Bearer ${human}` });
    try {
      const res = await fetch(`${base()}/api/v1/events/stream?task_id=${TASK}`, { headers: { authorization: `Bearer ${human}` } });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      expect(res.headers.get('cache-control')).toBe('no-store');
      void res.body?.cancel();
    } finally {
      s.close();
    }
  });
});
