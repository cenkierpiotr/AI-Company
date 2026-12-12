import { describe, expect, it } from 'vitest';
import {
  acceptProposal, detectProposals, recordProposal, rejectProposal,
  type ProposalDraft, type SopSignal,
} from '../../src/procedures/improvement.js';
import { AG, H1, MemStore, MemWriter, PROC, V1, dir, ev, goodSteps } from './sop-fakes.js';

const now = new Date('2026-12-01T10:00:00Z');
const day = (d: number) => new Date(now.getTime() - d * 86_400_000);
const sig = (n: number, daysAgo: number, over: Partial<SopSignal> = {}): SopSignal => ({
  eventId: ev(n), kind: 'human_correction', procedureId: PROC, stepNo: 2, changeCode: 'tone', at: day(daysAgo), ...over,
});
const bases = new Map([[PROC, V1]]);
const human = { id: H1, kind: 'human' as const, isActive: true };
const five = () => [1, 2, 3, 4, 5].map((n) => sig(n, n));

describe('detectProposals', () => {
  it('5 tych samych poprawek w 30 dniach daje propozycje ze zdarzeniami zrodlowymi', () => {
    const r = detectProposals(five(), now, bases);
    expect(r).toHaveLength(1);
    expect(r[0]!.evidence.event_ids).toEqual([1, 2, 3, 4, 5].map(ev));
    expect(r[0]!.evidence.count).toBe(5);
    expect(r[0]!.baseVersionId).toBe(V1);
  });
  it('4 poprawki to za malo', () => {
    expect(detectProposals([1, 2, 3, 4].map((n) => sig(n, n)), now, bases)).toEqual([]);
  });
  it('zdarzenia starsze niz 30 dni nie licza sie do progu', () => {
    expect(detectProposals([1, 2, 3, 4].map((n) => sig(n, n)).concat(sig(5, 31)), now, bases)).toEqual([]);
  });
  it('rozne kody zmian nie sumuja sie', () => {
    const s = [1, 2, 3].map((n) => sig(n, n)).concat([4, 5].map((n) => sig(n, n, { changeCode: 'facts' })));
    expect(detectProposals(s, now, bases)).toEqual([]);
  });
  it('zduplikowane eventId liczone raz', () => {
    expect(detectProposals([1, 1, 1, 1, 1].map((n) => sig(n, 1)), now, bases)).toEqual([]);
  });
  it('brak biezacej wersji procedury pomija propozycje', () => {
    expect(detectProposals(five(), now, new Map())).toEqual([]);
  });
});

describe('recordProposal', () => {
  const draft = (): ProposalDraft => detectProposals(five(), now, bases)[0]!;
  it('zapisuje poprawna propozycje jako draft', async () => {
    const r = await recordProposal(new MemStore(), draft(), 'c');
    expect(r.ok && r.value.status).toBe('draft');
  });
  it('odrzuca propozycje bez evidence', async () => {
    const d = { ...draft(), evidence: undefined } as unknown as ProposalDraft;
    expect((await recordProposal(new MemStore(), d, 'c')).ok).toBe(false);
  });
  it('odrzuca evidence z pusta lista zdarzen lub niezgodnym licznikiem', async () => {
    const d = draft();
    expect((await recordProposal(new MemStore(), { ...d, evidence: { ...d.evidence, event_ids: [], count: 0 } }, 'c')).ok).toBe(false);
    expect((await recordProposal(new MemStore(), { ...d, evidence: { ...d.evidence, count: 99 } }, 'c')).ok).toBe(false);
  });
  it('odrzuca obce pola w evidence i diff', async () => {
    const d = draft();
    const bad = { ...d, evidence: { ...d.evidence, author_email: 'a@b.pl' } } as unknown as ProposalDraft;
    expect((await recordProposal(new MemStore(), bad, 'c')).ok).toBe(false);
    const bad2 = { ...d, diff: { ...d.diff, text: 'x' } } as unknown as ProposalDraft;
    expect((await recordProposal(new MemStore(), bad2, 'c')).ok).toBe(false);
  });
});

describe('zadna zmiana procedury bez zatwierdzenia czlowieka', () => {
  const setup = async () => {
    const store = new MemStore();
    const writer = new MemWriter();
    const rec = await recordProposal(store, detectProposals(five(), now, bases)[0]!, 'c');
    if (!rec.ok) throw new Error('setup');
    return { store, writer, id: rec.value.id, deps: { store, writer, directory: dir } };
  };
  it('samo zapisanie propozycji nie tworzy wersji', async () => {
    const { writer } = await setup();
    expect(writer.created).toHaveLength(0);
  });
  it('agent nie akceptuje ani nie odrzuca', async () => {
    const { deps, id, store, writer } = await setup();
    const agent = { id: AG, kind: 'agent' as const, isActive: true };
    const a = await acceptProposal(deps, id, agent, goodSteps(), now, 'c');
    expect(!a.ok && a.error.code).toBe('FORBIDDEN');
    const r = await rejectProposal(store, id, agent, now, 'c');
    expect(!r.ok && r.error.code).toBe('FORBIDDEN');
    expect(writer.created).toHaveLength(0);
    expect(store.rows.get(id)!.status).toBe('draft');
  });
  it('czlowiek akceptuje: nowa wersja przez sciezke T03, zatwierdzajacy zapisany', async () => {
    const { deps, id, writer, store } = await setup();
    const r = await acceptProposal(deps, id, human, goodSteps(), now, 'c');
    expect(r.ok && r.value.versionId).toBe('v2');
    expect(writer.created).toHaveLength(1);
    expect(store.rows.get(id)).toMatchObject({ status: 'accepted', decidedByPersonId: H1 });
  });
  it('pelna walidacja RACI: agent jako accountable blokuje akceptacje', async () => {
    const { deps, id, writer, store } = await setup();
    const bad = goodSteps();
    bad[0]!.raci.accountable = AG;
    const r = await acceptProposal(deps, id, human, bad, now, 'c');
    expect(!r.ok && r.error.code).toBe('RACI_INVALID');
    expect(writer.created).toHaveLength(0);
    expect(store.rows.get(id)!.status).toBe('draft');
  });
  it('nieaktualna baza (nowsza wersja procedury) konfliktuje', async () => {
    const { deps, id, writer } = await setup();
    writer.current = 'inna';
    const r = await acceptProposal(deps, id, human, goodSteps(), now, 'c');
    expect(!r.ok && r.error.code).toBe('CONFLICT');
  });
  it('rozstrzygnieta propozycja nie akceptuje sie drugi raz', async () => {
    const { deps, id, writer } = await setup();
    await acceptProposal(deps, id, human, goodSteps(), now, 'c');
    const r = await acceptProposal(deps, id, human, goodSteps(), now, 'c');
    expect(!r.ok && r.error.code).toBe('CONFLICT');
    expect(writer.created).toHaveLength(1);
  });
  it('odrzucenie przez czlowieka nie tworzy wersji', async () => {
    const { store, id, writer } = await setup();
    expect((await rejectProposal(store, id, human, now, 'c')).ok).toBe(true);
    expect(writer.created).toHaveLength(0);
    expect(store.rows.get(id)!.status).toBe('rejected');
  });
});
