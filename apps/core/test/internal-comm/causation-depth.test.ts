import { describe, expect, it } from 'vitest';
import { validateMeta } from '../../src/audit/meta.js';
import { checkCausationDepth, effectiveMaxDepth } from '../../src/internal-comm/index.js';
import { A, B, H, THREAD, setup } from './helpers.js';

describe('depth', () => {
  it('glebokosc 6 odrzucona z Actionable Error', () => {
    const r = checkCausationDepth(6, 5, 'c-1');
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('DEPTH_EXCEEDED');
  });
  it('0..5 przechodzi', () => {
    for (let d = 0; d <= 5; d += 1) expect(checkCausationDepth(d, 5, 'c').ok).toBe(true);
  });
  it('effectiveMaxDepth: fail closed do sufitu 5', () => {
    expect(effectiveMaxDepth(null)).toBe(5);
    expect(effectiveMaxDepth(99)).toBe(5);
    expect(effectiveMaxDepth(0)).toBe(5);
    expect(effectiveMaxDepth(3)).toBe(3);
  });
});

describe('InternalCommService glebokosc i taint', () => {
  it('lancuch od czlowieka: glebokosc rosnie, 6. krok odrzucony, kolejka wstrzymana', async () => {
    const { svc, req, store, incidents, alerts, audit } = await setup();
    const first = await svc.send(req({ sender: H, recipient: A, causationId: 'root-evt' }));
    expect(first.ok && first.message.causationDepth).toBe(0);
    let prev = first.ok ? first.message.id : '';
    const pairs = [[A, B], [B, A], [A, B], [B, A], [A, B], [B, A]] as const;
    for (let i = 0; i < 6; i += 1) {
      const r = await svc.send(req({ sender: pairs[i]![0], recipient: pairs[i]![1], causationId: prev }));
      if (i < 5 && r.ok) { expect(r.message.causationDepth).toBe(i + 1); prev = r.message.id; continue; }
      expect(r.ok).toBe(false);
      if (!r.ok) { expect(r.rule).toBe('depth_exceeded'); expect(r.error.code).toBe('DEPTH_EXCEEDED'); expect(r.paused).toBe(true); }
    }
    expect((await store.getThread(THREAD))?.status).toBe('paused');
    expect(incidents.incidents).toHaveLength(1);
    expect(alerts.alerts[0]?.code).toBe('depth_exceeded');
    for (const e of audit.entries) expect(() => validateMeta(e.meta)).not.toThrow();
    const after = await svc.send(req({ sender: H, recipient: A, causationId: 'x' }));
    expect(after.ok).toBe(false);
  });

  it('limit z instance_settings (3) obowiazuje', async () => {
    const { svc, req } = await setup(3);
    let prev = 'root';
    let stopped = -1;
    const seq = [H, A, B, A, B, A];
    for (let i = 0; i < 5; i += 1) {
      const r = await svc.send(req({ sender: seq[i]!, recipient: seq[i + 1]!, causationId: prev }));
      if (!r.ok) { stopped = i; break; }
      prev = r.message.id;
    }
    expect(stopped).toBe(4);
  });

  it('taint propaguje sie: untrusted zrodlo skazi caly lancuch', async () => {
    const { svc, req } = await setup();
    const m1 = await svc.send(req({ sender: H, recipient: A, causationId: 'evt', taintSources: ['email:x@y.pl'] }));
    expect(m1.ok && m1.message.taint).toBe('untrusted');
    const m2 = await svc.send(req({ sender: A, recipient: B, causationId: m1.ok ? m1.message.id : '', taintSources: ['human:op'] }));
    expect(m2.ok && m2.message.taint).toBe('untrusted');
  });

  it('agent nie moze zaczac nowego lancucha ani wyslac poza watkiem', async () => {
    const { svc, req } = await setup();
    const r = await svc.send(req({ sender: A, recipient: B, causationId: 'nowy' }));
    expect(!r.ok && r.rule).toBe('agent_root_forbidden');
    const r2 = await svc.send(req({ sender: { kind: 'agent', id: 'obcy' }, recipient: B, causationId: 'n' }));
    expect(!r2.ok && r2.rule).toBe('not_participant');
  });
});
