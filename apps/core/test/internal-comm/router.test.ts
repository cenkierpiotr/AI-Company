import { describe, expect, it } from 'vitest';
import type { Envelope } from '@acos/contracts';
import { InternalSendRouter, INTERNAL_SEND_TYPE } from '../../src/internal-comm/index.js';
import { setup, A, B, H, THREAD } from './helpers.js';

const uuid = (n: number): string => `urn:uuid:00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const bareId = (n: number): string => uuid(n).slice(9);

const env = (over: Partial<Envelope> & { id: string; causation_id: string }): Envelope =>
  ({
    instance: 'i', spec_version: '1', schema_version: '1.0.0', type: INTERNAL_SEND_TYPE, source: 's',
    actor: { kind: 'agent', id: A.id }, intent_id: uuid(90), causation_depth: 0, correlation_id: uuid(91),
    idempotency_key: 'k', ts: '2026-11-30T10:00:00Z',
    taint: { level: 'trusted', sources: ['human:op'] },
    payload: { thread_id: THREAD, to: { kind: 'agent', id: B.id } },
    ...over,
  }) as Envelope;

async function build() {
  const s = await setup(null);
  const passed: string[] = [];
  const router = new InternalSendRouter({
    engine: { decide: async (e) => { passed.push(e.type); return { status: 'rejected', rule: 'x' } as never; } },
    comm: s.svc,
    store: s.store,
  });
  return { ...s, router, passed };
}

describe('InternalSendRouter', () => {
  it('inne typy trafiaja do silnika polityk', async () => {
    const { router, passed } = await build();
    await router.decide(env({ id: uuid(1), causation_id: uuid(2), type: 'intent.email.send' }));
    expect(passed).toEqual(['intent.email.send']);
  });

  it('dostarcza wiadomosc jako odpowiedz na istniejaca', async () => {
    const { router, store } = await build();
    await store.recordMessage({ id: bareId(2), threadId: THREAD, causationId: bareId(99), depth: 0, from: H, to: A, taint: 'trusted' });
    const r = await router.decide(env({ id: uuid(1), causation_id: uuid(2) }));
    expect(r).toMatchObject({ status: 'delivered', subject: 'evt.internal.message' });
    expect((await store.getLineage(bareId(1)))?.depth).toBe(1);
  });

  it('jest idempotentny dla ponownej koperty', async () => {
    const { router, store, audit } = await build();
    await store.recordMessage({ id: bareId(2), threadId: THREAD, causationId: bareId(99), depth: 0, from: H, to: A, taint: 'trusted' });
    await router.decide(env({ id: uuid(1), causation_id: uuid(2) }));
    const n = audit.entries.length;
    expect(await router.decide(env({ id: uuid(1), causation_id: uuid(2) }))).toMatchObject({ status: 'delivered' });
    expect(audit.entries.length).toBe(n);
  });

  it('odrzuca agenta bez wiadomosci zrodlowej', async () => {
    const { router } = await build();
    const r = await router.decide(env({ id: uuid(1), causation_id: uuid(3) }));
    expect(r).toMatchObject({ status: 'rejected', rule: 'agent_root_forbidden' });
  });

  it('odrzuca zly ladunek i nadawce systemowego', async () => {
    const { router } = await build();
    expect(await router.decide(env({ id: uuid(1), causation_id: uuid(2), payload: {} }))).toMatchObject({ rule: 'invalid_payload' });
    expect(await router.decide(env({ id: uuid(4), causation_id: uuid(2), actor: { kind: 'system', id: 'x' } }))).toMatchObject({ rule: 'sender_kind' });
  });
});
