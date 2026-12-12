import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import {
  DelegationService,
  InMemoryDelegationStore,
  effectiveApprovalLimit,
  type DelegationDirectory,
} from '../../src/org/delegation.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const B = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const C = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
const D = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004';
const AG = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1';
const ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000ad';

const kinds: Record<string, 'human' | 'agent'> = { [A]: 'human', [B]: 'human', [C]: 'human', [D]: 'human', [AG]: 'agent', [ADMIN]: 'human' };
const dir: DelegationDirectory = {
  kindOf: async (id) => kinds[id] ?? null,
  roleOf: async (id) => (id === A ? 'approver' : id === ADMIN ? 'admin' : id === B || id === C || id === D ? 'viewer' : null),
};

const T0 = new Date('2026-12-01T08:00:00Z');
const H = 3600_000;

function setup() {
  const clock = new FakeClock(T0);
  const audit = new FakeAuditSink();
  const svc = new DelegationService({ store: new InMemoryDelegationStore(), directory: dir, clock, audit });
  return { clock, audit, svc };
}

const input = (from: string, to: string, over: Partial<{ scope: 'all' | 'critical'; fromMs: number; toMs: number }> = {}) => ({
  fromPersonId: from,
  toPersonId: to,
  scope: over.scope ?? ('all' as const),
  validFrom: new Date(T0.getTime() + (over.fromMs ?? 0)),
  validTo: new Date(T0.getTime() + (over.toMs ?? 48 * H)),
  reasonCode: 'vacation' as const,
  createdBy: ADMIN,
});

describe('delegacja: tworzenie', () => {
  it('zwykla delegacja czlowiek -> czlowiek przechodzi i trafia do audytu', async () => {
    const { svc, audit } = setup();
    const r = await svc.create(input(A, B));
    expect(r.ok).toBe(true);
    expect(audit.entries.map((e) => e.action)).toContain('delegation.created');
  });

  it('nie mozna delegowac na agenta (VALIDATION_FAILED)', async () => {
    const { svc } = setup();
    const r = await svc.create(input(A, AG));
    expect(r.ok).toBe(false);
    if (!r.ok) {
      expect(r.error.code).toBe('VALIDATION_FAILED');
      expect(r.error.field_errors?.[0]?.field).toBe('to_person_id');
    }
  });

  it('agent nie moze byc delegujacym, nieznana osoba odrzucona', async () => {
    const { svc } = setup();
    expect((await svc.create(input(AG, A))).ok).toBe(false);
    expect((await svc.create(input(A, 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000ff'))).ok).toBe(false);
  });

  it('samodelegacja i zle okno czasu odrzucone', async () => {
    const { svc } = setup();
    expect((await svc.create(input(A, A))).ok).toBe(false);
    expect((await svc.create(input(A, B, { fromMs: 5 * H, toMs: 5 * H }))).ok).toBe(false);
  });

  it('lancuch zastepstw max 2: A->B->C ok, A->B->C->D odrzucone', async () => {
    const { svc } = setup();
    expect((await svc.create(input(A, B))).ok).toBe(true);
    expect((await svc.create(input(B, C))).ok).toBe(true);
    const r = await svc.create(input(C, D));
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.field_errors?.[0]?.message).toMatch(/lancuch/i);
  });

  it('lancuch liczony takze od strony wstawiania w srodek (A->B, C->D, potem B->C)', async () => {
    const { svc } = setup();
    await svc.create(input(A, B));
    await svc.create(input(C, D));
    expect((await svc.create(input(B, C))).ok).toBe(false);
  });

  it('cykl odrzucony (A->B, B->A)', async () => {
    const { svc } = setup();
    await svc.create(input(A, B));
    expect((await svc.create(input(B, A))).ok).toBe(false);
  });
});

describe('delegacja: effectiveApprovers i wygasanie (FakeClock)', () => {
  it('urlop A: uprawnienia przechodza na zastepce tylko w oknie', async () => {
    const { svc, clock } = setup();
    await svc.create(input(A, B, { fromMs: 2 * H, toMs: 10 * H }));
    expect((await svc.effectiveApprovers(A)).map((x) => x.personId)).toEqual([A]);
    clock.advance(3 * H);
    expect((await svc.effectiveApprovers(A)).map((x) => x.personId).sort()).toEqual([A, B].sort());
    clock.advance(7 * H); // t = 10h: valid_to wylacznie
    expect((await svc.effectiveApprovers(A)).map((x) => x.personId)).toEqual([A]);
  });

  it('lancuch dwustopniowy daje zastepce zastepcy, glebokosc 2', async () => {
    const { svc } = setup();
    await svc.create(input(A, B));
    await svc.create(input(B, C));
    const res = await svc.effectiveApprovers(A);
    expect(res.find((x) => x.personId === C)?.depth).toBe(2);
  });

  it('odwolana delegacja przestaje dzialac od razu i trafia do audytu', async () => {
    const { svc, audit } = setup();
    const r = await svc.create(input(A, B));
    if (!r.ok) throw new Error('setup');
    await svc.revoke(r.delegation.id, ADMIN);
    expect((await svc.effectiveApprovers(A)).map((x) => x.personId)).toEqual([A]);
    expect(audit.entries.map((e) => e.action)).toContain('delegation.revoked');
  });

  it('zakres: delegacja critical nie obejmuje strefy routine', async () => {
    const { svc } = setup();
    await svc.create(input(A, B, { scope: 'critical' }));
    expect((await svc.effectiveApprovers(A, 'routine')).map((x) => x.personId)).toEqual([A]);
    expect((await svc.effectiveApprovers(A, 'critical')).map((x) => x.personId)).toContain(B);
  });
});

describe('delegacja: resolveForActor', () => {
  it('zastepca z rola viewer dostaje uprawnienie od approvera A', async () => {
    const { svc } = setup();
    const c = await svc.create(input(A, B));
    if (!c.ok) throw new Error('setup');
    const g = await svc.resolveForActor(B, 'attention');
    expect(g?.fromPersonId).toBe(A);
    expect(g?.delegationIds).toEqual([c.delegation.id]);
  });

  it('delegacja od osoby bez prawa zatwierdzania (viewer) nic nie daje', async () => {
    const { svc } = setup();
    await svc.create(input(B, C));
    expect(await svc.resolveForActor(C, 'attention')).toBeNull();
  });

  it('po wygasnieciu brak uprawnienia', async () => {
    const { svc, clock } = setup();
    await svc.create(input(A, B, { toMs: H }));
    clock.advance(2 * H);
    expect(await svc.resolveForActor(B, 'attention')).toBeNull();
  });

  it('lancuch A->B->C: C dziedziczy uprawnienia A', async () => {
    const { svc } = setup();
    await svc.create(input(A, B));
    await svc.create(input(B, C));
    const g = await svc.resolveForActor(C, 'attention');
    expect(g?.fromPersonId).toBe(A);
    expect(g?.delegationIds).toHaveLength(2);
  });
});

describe('delegacja nie zwieksza limitow kwotowych', () => {
  it('efektywny limit to minimum limitu zastepcy i delegujacego', () => {
    expect(effectiveApprovalLimit(1000, 50_000)).toBe(1000);
    expect(effectiveApprovalLimit(50_000, 1000)).toBe(1000);
    expect(effectiveApprovalLimit(null, 1000)).toBe(1000);
    expect(effectiveApprovalLimit(1000, null)).toBe(1000);
    expect(effectiveApprovalLimit(null, null)).toBeNull();
  });
});
