import { describe, expect, it } from 'vitest';
import { A, B, H, THREAD, setup } from './helpers.js';

describe('wykrywanie petli', () => {
  it('symulacja dwoch agentow zlecajacych sobie nawzajem konczy sie zatrzymaniem w 5 krokach', async () => {
    const { svc, req, store, incidents, alerts } = await setup();
    const root = await svc.send(req({ sender: H, recipient: A, causationId: 'evt-0' }));
    let prev = root.ok ? root.message.id : '';
    let from = A;
    let to = B;
    let accepted = 0;
    let stopped = false;
    for (let i = 0; i < 20 && !stopped; i += 1) {
      const r = await svc.send(req({ sender: from, recipient: to, causationId: prev }));
      if (r.ok) { accepted += 1; prev = r.message.id; [from, to] = [to, from]; } else stopped = true;
    }
    expect(stopped).toBe(true);
    expect(accepted).toBe(5);
    expect((await store.getThread(THREAD))?.status).toBe('paused');
    expect(incidents.incidents).toHaveLength(1);
    expect(alerts.alerts).toHaveLength(1);
  });

  it('ten sam causation_id dwa razy (ta sama para) to cykl', async () => {
    const { svc, req, store, incidents } = await setup();
    const m = await svc.send(req({ sender: H, recipient: A, causationId: 'evt-0' }));
    const id = m.ok ? m.message.id : '';
    expect((await svc.send(req({ sender: A, recipient: B, causationId: id }))).ok).toBe(true);
    const dup = await svc.send(req({ sender: A, recipient: B, causationId: id }));
    expect(!dup.ok && dup.rule).toBe('duplicate_causation');
    expect((await store.getThread(THREAD))?.status).toBe('paused');
    expect(incidents.incidents).toHaveLength(1);
  });

  it('fan-out jednego rodzica do roznych adresatow nie jest cyklem', async () => {
    const { svc, req } = await setup();
    const m = await svc.send(req({ sender: H, recipient: A, causationId: 'evt-0' }));
    const id = m.ok ? m.message.id : '';
    expect((await svc.send(req({ sender: A, recipient: B, causationId: id }))).ok).toBe(true);
    expect((await svc.send(req({ sender: A, recipient: H, causationId: id }))).ok).toBe(true);
  });

  it('wiadomosc z cudzego watku odrzucona', async () => {
    const { svc, req, store } = await setup();
    await store.createThread({ id: 't2', subject: 'Inny', teamId: null, createdBy: H.id });
    for (const p of [A, B, H]) await store.addParticipant('t2', p);
    const m = await svc.send(req({ threadId: 't2', sender: H, recipient: A, causationId: 'e' }));
    const r = await svc.send(req({ sender: A, recipient: B, causationId: m.ok ? m.message.id : '' }));
    expect(!r.ok && r.rule).toBe('foreign_causation');
  });
});
