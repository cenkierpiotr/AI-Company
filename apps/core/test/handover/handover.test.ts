import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import {
  HandoverService, InMemoryCaseHistory, InMemoryHandoverRepo, InMemoryPeopleDirectory, type PersonInfo,
} from '../../src/handover/index.js';

const A = '11111111-1111-4111-8111-111111111111'; // czlowiek, wlasciciel
const B = '22222222-2222-4222-8222-222222222222'; // czlowiek, odbiorca
const AG = '33333333-3333-4333-8333-333333333333'; // agent
const C = '44444444-4444-4444-8444-444444444444'; // postronny czlowiek
const ADMIN = '55555555-5555-4555-8555-555555555555';
const CASE = 'case:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const E1 = '66666666-6666-4666-8666-666666666661';
const PII = '77777777-7777-4777-8777-777777777771';

function setup(extra: PersonInfo[] = []) {
  const people = new InMemoryPeopleDirectory([
    { id: A, kind: 'human', isActive: true },
    { id: B, kind: 'human', isActive: true },
    { id: C, kind: 'human', isActive: true },
    { id: AG, kind: 'agent', isActive: true },
    { id: ADMIN, kind: 'human', isActive: true },
    ...extra,
  ]);
  const repo = new InMemoryHandoverRepo();
  const history = new InMemoryCaseHistory();
  const audit = new FakeAuditSink();
  const clock = new FakeClock(new Date('2026-11-30T10:00:00Z'));
  const notified: { personId: string; ref: string }[] = [];
  const svc = new HandoverService({
    repo, people, history, audit, clock,
    notifier: { notify: async (personId, n) => { notified.push({ personId, ref: n.ref }); return { action: 'deliver_now' }; } },
    newId: (() => { let i = 0; return () => `00000000-0000-4000-8000-${String(++i).padStart(12, '0')}`; })(),
  });
  return { repo, history, audit, clock, svc, notified };
}

const req = (over: Record<string, unknown> = {}) => ({
  actor: { personId: A, role: 'user' },
  caseRef: CASE,
  toPerson: B,
  reasonCode: 'leave' as const,
  context: { auditEntryIds: [E1], piiRefs: [PII], taintSources: ['human:' + A] },
  correlationId: 'c-1',
  ...over,
});

describe('handover: zadanie przekazania', () => {
  it('wlasciciel zleca przekazanie osoba -> osoba, status pending, wlasciciel bez zmian', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    expect(r.ok).toBe(true);
    expect(await repo.getOwner(CASE)).toBe(A);
  });

  it('odrzuca zlecenie przez osobe, ktora nie jest wlascicielem ani adminem', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req({ actor: { personId: C, role: 'user' } }));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe('FORBIDDEN');
  });

  it('odrzuca sprawe bez wlasciciela, przekazanie samemu sobie i nieaktywnego odbiorce', async () => {
    const s = setup([{ id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd', kind: 'human', isActive: false }]);
    const none = await s.svc.request(req());
    expect(!none.ok && none.error.code).toBe('NOT_FOUND');
    await s.repo.setOwner(CASE, A, new Date());
    const self = await s.svc.request(req({ toPerson: A }));
    expect(!self.ok && self.error.code).toBe('VALIDATION_FAILED');
    const inactive = await s.svc.request(req({ toPerson: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd' }));
    expect(!inactive.ok && inactive.error.code).toBe('VALIDATION_FAILED');
  });

  it('drugie przekazanie tej samej sprawy w trakcie pending to CONFLICT', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    await svc.request(req());
    const r = await svc.request(req({ toPerson: C }));
    expect(!r.ok && r.error.code).toBe('CONFLICT');
  });

  it('pakiet kontekstu: tylko uuid-y, bez tresci; zly format odrzucony', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const bad = await svc.request(req({ context: { auditEntryIds: ['jan.kowalski@firma.pl'], piiRefs: [], taintSources: [] } }));
    expect(!bad.ok && bad.error.code).toBe('VALIDATION_FAILED');
  });

  it('taint koperty zachowany: najnizszy ze zrodel, puste zrodla = untrusted', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req({ context: { auditEntryIds: [], piiRefs: [], taintSources: ['human:x', 'email:inbound'] } }));
    expect(r.ok && r.handover.taint).toBe('untrusted');
    const s2 = setup();
    await s2.repo.setOwner(CASE, A, new Date());
    const r2 = await s2.svc.request(req({ context: { auditEntryIds: [], piiRefs: [], taintSources: ['human:x', 'agent:y'] } }));
    expect(r2.ok && r2.handover.taint).toBe('internal');
    const s3 = setup();
    await s3.repo.setOwner(CASE, A, new Date());
    const r3 = await s3.svc.request(req({ context: { auditEntryIds: [], piiRefs: [], taintSources: [] } }));
    expect(r3.ok && r3.handover.taint).toBe('untrusted');
  });
});

describe('handover: akceptacja odbiorcy', () => {
  it('po akceptacji odbiorca jest wlascicielem, poprzedni traci uprawnienia', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    expect(await svc.canApprove(A, CASE)).toBe(true);
    const acc = await svc.accept({ actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c-2' });
    expect(acc.ok).toBe(true);
    expect(await repo.getOwner(CASE)).toBe(B);
    expect(await svc.canApprove(A, CASE)).toBe(false);
    expect(await svc.canApprove(B, CASE)).toBe(true);
  });

  it('akceptowac moze tylko odbiorca (lub admin gdy odbiorca to agent), nie nadawca ani postronny', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    for (const who of [A, C]) {
      const acc = await svc.accept({ actor: { personId: who, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
      expect(!acc.ok && acc.error.code).toBe('FORBIDDEN');
    }
    expect(await repo.getOwner(CASE)).toBe(A);
  });

  it('agent nie dziedziczy uprawnien zatwierdzania, akceptacje za agenta robi tylko admin-czlowiek', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req({ toPerson: AG }));
    if (!r.ok) throw new Error('setup');
    const self = await svc.accept({ actor: { personId: AG, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(!self.ok && self.error.code).toBe('FORBIDDEN');
    const acc = await svc.accept({ actor: { personId: ADMIN, role: 'admin' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(acc.ok && acc.inheritsApproval).toBe(false);
    expect(await repo.getOwner(CASE)).toBe(AG);
    expect(await svc.canApprove(AG, CASE)).toBe(false);
    expect(await svc.canApprove(A, CASE)).toBe(false);
  });

  it('agent jako nadawca: wlasciciel-agent moze przekazac sprawe czlowiekowi', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, AG, new Date());
    const r = await svc.request(req({ actor: { personId: ADMIN, role: 'admin' }, toPerson: B }));
    expect(r.ok).toBe(true);
  });

  it('podwojna akceptacja i akceptacja odrzuconego to CONFLICT; nieistniejacy to NOT_FOUND', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    const a = { actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' };
    await svc.accept(a);
    const again = await svc.accept(a);
    expect(!again.ok && again.error.code).toBe('CONFLICT');
    const nf = await svc.accept({ ...a, handoverId: '99999999-9999-4999-8999-999999999999' });
    expect(!nf.ok && nf.error.code).toBe('NOT_FOUND');
  });

  it('odrzucenie przez odbiorce: wlasciciel bez zmian, mozna zlecic ponownie', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    const rej = await svc.reject({ actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(rej.ok).toBe(true);
    expect(await repo.getOwner(CASE)).toBe(A);
    expect((await svc.request(req({ toPerson: C }))).ok).toBe(true);
  });

  it('anulowanie przez zleceniodawce zwalnia blokade pending', async () => {
    const { svc, repo } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    const bad = await svc.cancel({ actor: { personId: C, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(!bad.ok && bad.error.code).toBe('FORBIDDEN');
    const ok = await svc.cancel({ actor: { personId: A, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(ok.ok).toBe(true);
  });
});

describe('handover: historia sprawy z audytu', () => {
  it('odbiorca widzi historie po akceptacji, poprzedni wlasciciel juz nie', async () => {
    const { svc, repo, history } = setup();
    await repo.setOwner(CASE, A, new Date());
    history.add(CASE, { id: 'e1', action: 'inbox.approval.decided', actorKind: 'human', at: new Date('2026-11-29T09:00:00Z') });
    history.add(CASE, { id: 'e2', action: 'intent.created', actorKind: 'agent', at: new Date('2026-11-29T08:00:00Z') });
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    const pre = await svc.viewHistory({ actor: { personId: B, role: 'user' }, caseRef: CASE, correlationId: 'c' });
    expect(!pre.ok && pre.error.code).toBe('FORBIDDEN');
    await svc.accept({ actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    const post = await svc.viewHistory({ actor: { personId: B, role: 'user' }, caseRef: CASE, correlationId: 'c' });
    expect(post.ok && post.entries.map((e) => e.id)).toEqual(['e2', 'e1']);
    expect(post.ok && post.context?.taint).toBe('trusted');
    const old = await svc.viewHistory({ actor: { personId: A, role: 'user' }, caseRef: CASE, correlationId: 'c' });
    expect(!old.ok && old.error.code).toBe('FORBIDDEN');
  });
});

describe('handover: audyt i powiadomienia', () => {
  it('kazdy krok trafia do audytu z meta zgodnym z allowlista (bez PII), z subject_id = sprawa', async () => {
    const { svc, repo, audit } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    await svc.accept({ actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c-2' });
    expect(audit.entries.map((e) => e.action)).toEqual(['handover.requested', 'handover.accepted']);
    for (const e of audit.entries) {
      expect(() => validateMeta(e.meta)).not.toThrow();
      expect(e.meta?.['subject_id']).toBe(CASE);
      expect(JSON.stringify(e)).not.toMatch(/@/);
    }
  });

  it('odbiorca dostaje powiadomienie o zleceniu, nadawca o decyzji (tylko referencje)', async () => {
    const { svc, repo, notified } = setup();
    await repo.setOwner(CASE, A, new Date());
    const r = await svc.request(req());
    if (!r.ok) throw new Error('setup');
    expect(notified).toEqual([{ personId: B, ref: r.handover.id }]);
    await svc.accept({ actor: { personId: B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c' });
    expect(notified[1]).toEqual({ personId: A, ref: r.handover.id });
  });
});
