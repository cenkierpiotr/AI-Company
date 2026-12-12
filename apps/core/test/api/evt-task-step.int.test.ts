// Wymaga dzialajacego NATS z JetStream (docker compose -f infra/compose/docker-compose.yml up -d).
// Test integracyjny: publikacja evt.task.step do NATS i odbior przez SSE (NatsStepSource).
import { SystemClock } from '@acos/contracts';
import { InMemorySecretStore } from '@acos/crypto';
import { connect, headers, type NatsConnection } from 'nats';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { NatsStepSource } from '../../src/api/nats-step-source.js';
import { registerEventsStreamRoute } from '../../src/api/events-stream.js';
import { buildApp } from '../../src/app.js';
import { bearerAuthenticator, TokenService } from '../../src/auth/tokens.js';
import { EVT_TASK_STEP } from '@acos/contracts';

const TASK = '22222222-2222-4222-8222-222222222222';
const AGENT = '11111111-1111-4111-8111-111111111111';

let nc: NatsConnection;
let sub: NatsConnection;
let app: ReturnType<typeof buildApp>;
let port: number;
let human: string;

beforeAll(async () => {
  const servers = process.env['NATS_URL'] ?? 'nats://127.0.0.1:4222';
  const token = process.env['NATS_TOKEN'];
  nc = await connect({ servers, token });
  sub = await connect({ servers, token }); // osobne polaczenie: drain w afterAll nie zrywa subskrypcji
  const source = new NatsStepSource({ nc: sub });
  const secrets = new InMemorySecretStore();
  await secrets.set('api-token-hmac-key', Buffer.alloc(32, 7));
  const tokens = new TokenService({ secrets, clock: new SystemClock() });
  human = await tokens.sign({ person_id: 'p-1', role: 'viewer' }, 600);
  app = buildApp({
    checks: { postgres: async () => {}, nats: async () => {} },
    register: (a) => registerEventsStreamRoute(a, { authenticate: bearerAuthenticator(tokens), source, canViewTask: async () => true }),
  });
  await app.listen({ host: '127.0.0.1', port: 0 });
  port = (app.server.address() as { port: number }).port;
});

afterAll(async () => {
  await app.close();
  await sub.drain();
  await nc.drain();
});

/** Otwiera strumien SSE i zbiera ramki; resolve przy pierwszej ramce z krokiem. */
function openStream(): { frames: Array<{ event: string; data: Record<string, unknown> }>; first: Promise<void>; close(): void } {
  const frames: Array<{ event: string; data: Record<string, unknown> }> = [];
  const ac = new AbortController();
  const first = new Promise<void>((resolve) => {
    void (async () => {
      const res = await fetch(`http://127.0.0.1:${port}/api/v1/events/stream?task_id=${TASK}`, {
        headers: { authorization: `Bearer ${human}` },
        signal: ac.signal,
      });
      expect(res.headers.get('content-type')).toContain('text/event-stream');
      const reader = res.body!.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let idx: number;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const raw = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          const data = /^data: (.*)$/m.exec(raw)?.[1];
          const ev = /^event: (.*)$/m.exec(raw)?.[1];
          if (data) {
            frames.push({ event: ev ?? '', data: JSON.parse(data) as Record<string, unknown> });
            resolve();
          }
        }
      }
    })().catch(() => undefined);
  });
  return { frames, first, close: () => ac.abort() };
}

describe('SSE + NATS (int): evt.task.step z NATS trafia do strumienia SSE', () => {
  it('krok opublikowany na evt.task.step jest widoczny w SSE w < 2 s', async () => {
    const s = openStream();
    try {
      // Czekamy az subskrypcja NatsStepSource zyje (polaczenie otwarte po listen).
      await nc.flush();
      await new Promise((r) => setTimeout(r, 300));
      const t0 = performance.now();
      const js = nc.jetstream();
      const h = headers();
      const env = {
        id: `urn:uuid:${randomUUID()}`,
        instance: 'acme',
        spec_version: '1',
        schema_version: '1.0.0',
        type: EVT_TASK_STEP,
        source: 'core.mcp',
        actor: { kind: 'agent' as const, id: AGENT },
        intent_id: `urn:uuid:${randomUUID()}`,
        causation_depth: 0,
        correlation_id: `urn:uuid:${TASK}`,
        causation_id: `urn:uuid:${TASK}`,
        idempotency_key: `task-step:${TASK}:1`,
        ts: new Date().toISOString(),
        taint: { level: 'internal', sources: [`agent:${AGENT}`] },
        payload: { task_id: TASK, seq: 1, kind: 'tool_call', label: 'Odczyt danych' },
      };
      h.set('Nats-Msg-Id', env.id);
      await js.publish(EVT_TASK_STEP, new TextEncoder().encode(JSON.stringify(env)), { headers: h });

      await Promise.race([s.first, new Promise((_, rej) => setTimeout(() => rej(new Error('SSE timeout')), 1900))]);
      expect(performance.now() - t0).toBeLessThan(2000);
      const step = s.frames.find((f) => (f.data['payload'] as { task_id?: string } | undefined)?.task_id === TASK);
      expect(step?.event).toBe('task.step');
      expect(step?.data['payload']).toMatchObject({ seq: 1, kind: 'tool_call', label: 'Odczyt danych' });
    } finally {
      s.close();
    }
  });
});
