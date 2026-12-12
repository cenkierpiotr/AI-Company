import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { BoardError, BoardService, type BoardActor } from '../../src/board/service.js';
import { InMemoryBoardStore } from '../../src/board/store.js';
import { createBoard, isBoardEnabled } from '../../src/board/wire.js';
import { BOARD_SIGN_INTENT } from '../../src/board/types.js';

const ROOT = resolve(__dirname, '../../../..');
const M1 = '00000000-0000-4000-8000-0000000000b1';
const M2 = '00000000-0000-4000-8000-0000000000b2';
const M3 = '00000000-0000-4000-8000-0000000000b3';
const human = (id: string): BoardActor => ({ kind: 'human', id });
const HUMAN = human(M1);
const AGENT: BoardActor = { kind: 'agent', id: '00000000-0000-4000-8000-000000000771' };

async function setup(members: string[] = [M1, M2, M3]) {
  const clock = new FakeClock(new Date('2027-03-01T10:00:00Z'));
  const store = new InMemoryBoardStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new BoardService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  for (const m of members) await svc.addMember(m, HUMAN);
  return { clock, store, inbox, audit, svc };
}

async function inVoting(s: Awaited<ReturnType<typeof setup>>) {
  const { resolution } = await s.svc.draftResolution({ title: 'Zatwierdzenie planu Lumera', body: 'Zarzad przyjmuje plan.' }, AGENT);
  await s.svc.openVoting(resolution.id, HUMAN);
  return resolution;
}

describe('board: czlonkowie i uchwaly', () => {
  it('czlonka powoluje tylko czlowiek; duplikat idempotentny; zly identyfikator INVALID', async () => {
    const s = await setup([]);
    await expect(s.svc.addMember(M1, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.addMember(M1, HUMAN)).created).toBe(true);
    expect((await s.svc.addMember(M1, HUMAN)).created).toBe(false);
    await expect(s.svc.addMember('nie-uuid', HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.deactivateMember(M2, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.deactivateMember(M2, HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('szkic uchwaly: numer RRRR/NNN rosnie, duplikat tytulu idempotentny, pusty tytul i tresc odrzucone', async () => {
    const s = await setup();
    const a = await s.svc.draftResolution({ title: 'Uchwala A', body: 'Tresc' }, AGENT);
    const b = await s.svc.draftResolution({ title: 'Uchwala B', body: 'Tresc' }, AGENT);
    const dup = await s.svc.draftResolution({ title: ' Uchwala A ', body: 'Inna tresc' }, AGENT);
    expect([a.resolution.number, b.resolution.number]).toEqual(['2027/001', '2027/002']);
    expect(dup.created).toBe(false);
    expect(dup.resolution.id).toBe(a.resolution.id);
    await expect(s.svc.draftResolution({ title: '', body: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftResolution({ title: 'x', body: '  ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect((await s.svc.register()).map((r) => r.number)).toEqual(['2027/001', '2027/002']);
  });
});

describe('board: glosowanie tylko czlowiek', () => {
  it('agent nie otwiera, nie glosuje i nie zamyka; nieczlonek nie glosuje; glos poza glosowaniem = CONFLICT', async () => {
    const s = await setup();
    const { resolution } = await s.svc.draftResolution({ title: 'U1', body: 'T' }, AGENT);
    await expect(s.svc.openVoting(resolution.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.castVote(resolution.id, 'for', human(M1))).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.openVoting(resolution.id, HUMAN);
    await expect(s.svc.openVoting(resolution.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.castVote(resolution.id, 'for', AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.castVote(resolution.id, 'for', human('00000000-0000-4000-8000-0000000000ff'))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.castVote(resolution.id, 'maybe' as 'for', human(M1))).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.closeVoting(resolution.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });

  it('otwarcie bez aktywnych czlonkow = INVALID', async () => {
    const s = await setup([]);
    const { resolution } = await s.svc.draftResolution({ title: 'U1', body: 'T' }, AGENT);
    await expect(s.svc.openVoting(resolution.id, HUMAN)).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('glos idempotentny, zmiana glosu = CONFLICT; odwolany czlonek nie glosuje i nie liczy sie do kworum', async () => {
    const s = await setup();
    const r = await inVoting(s);
    expect((await s.svc.castVote(r.id, 'for', human(M1))).created).toBe(true);
    expect((await s.svc.castVote(r.id, 'for', human(M1))).created).toBe(false);
    await expect(s.svc.castVote(r.id, 'against', human(M1))).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.deactivateMember(M3, HUMAN);
    await expect(s.svc.castVote(r.id, 'for', human(M3))).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect(await s.svc.tally(r.id)).toMatchObject({ for: 1, activeMembers: 2, quorum: false });
  });

  it('brak kworum blokuje zamkniecie; z kworum: za > przeciw = przyjeta; remis = odrzucona', async () => {
    const s = await setup();
    const r = await inVoting(s);
    await s.svc.castVote(r.id, 'for', human(M1));
    await expect(s.svc.closeVoting(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.castVote(r.id, 'abstain', human(M2));
    expect((await s.svc.closeVoting(r.id, HUMAN)).status).toBe('adopted');
    await expect(s.svc.closeVoting(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });

    const { resolution: tie } = await s.svc.draftResolution({ title: 'Remis', body: 'T' }, AGENT);
    await s.svc.openVoting(tie.id, HUMAN);
    await s.svc.castVote(tie.id, 'for', human(M1));
    await s.svc.castVote(tie.id, 'against', human(M2));
    expect((await s.svc.closeVoting(tie.id, HUMAN)).status).toBe('rejected');
  });
});

describe('board: podpis tylko czlowiek', () => {
  it('prosba o podpis tylko dla przyjetej uchwaly, raz do inboxu; agent nie podpisuje; podpis jednorazowy', async () => {
    const s = await setup();
    const r = await inVoting(s);
    await expect(s.svc.requestResolutionSignature(r.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.signResolution(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.castVote(r.id, 'for', human(M1));
    await s.svc.castVote(r.id, 'for', human(M2));
    await s.svc.closeVoting(r.id, HUMAN);
    const a = await s.svc.requestResolutionSignature(r.id, AGENT);
    const b = await s.svc.requestResolutionSignature(r.id, AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: BOARD_SIGN_INTENT, requiresContentPreview: true });
    await expect(s.svc.signResolution(r.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.signResolution(r.id, { kind: 'system', id: 'cron' })).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const signed = await s.svc.signResolution(r.id, human(M2));
    expect(signed).toMatchObject({ status: 'signed', signedBy: M2 });
    await expect(s.svc.signResolution(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });

  it('odrzuconej uchwaly nie da sie podpisac', async () => {
    const s = await setup();
    const r = await inVoting(s);
    await s.svc.castVote(r.id, 'against', human(M1));
    await s.svc.castVote(r.id, 'against', human(M2));
    expect((await s.svc.closeVoting(r.id, HUMAN)).status).toBe('rejected');
    await expect(s.svc.signResolution(r.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
});

describe('board: posiedzenia i protokoly', () => {
  it('posiedzenie idempotentne po terminie; zla data i pusty porzadek odrzucone; odbycie tylko czlowiek', async () => {
    const s = await setup();
    const a = await s.svc.scheduleMeeting({ scheduledAt: '2027-03-10T09:00:00Z', agenda: 'Plan roczny' }, AGENT);
    const b = await s.svc.scheduleMeeting({ scheduledAt: '2027-03-10T10:00:00+01:00', agenda: 'Inny' }, AGENT);
    expect([a.created, b.created]).toEqual([true, false]);
    await expect(s.svc.scheduleMeeting({ scheduledAt: 'zle', agenda: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.scheduleMeeting({ scheduledAt: '2027-04-01T09:00:00Z', agenda: ' ' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.markHeld(a.meeting.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markHeld('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });

  it('protokol: tylko po odbytym posiedzeniu, szkic nadpisywany, podpis tylko czlowiek, podpisany niezmienny', async () => {
    const s = await setup();
    const { meeting } = await s.svc.scheduleMeeting({ scheduledAt: '2027-03-10T09:00:00Z', agenda: 'Plan roczny' }, AGENT);
    await expect(s.svc.draftMinutes(meeting.id, 'Tresc', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.markHeld(meeting.id, HUMAN);
    await expect(s.svc.draftMinutes(meeting.id, '  ', AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftMinutes('brak', 'x', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    const d1 = await s.svc.draftMinutes(meeting.id, 'Wersja 1', AGENT);
    const d2 = await s.svc.draftMinutes(meeting.id, 'Wersja 2', AGENT);
    expect([d1.created, d2.created]).toEqual([true, false]);
    expect(d2.minutes.id).toBe(d1.minutes.id);
    expect(d2.minutes.body).toBe('Wersja 2');
    const q1 = await s.svc.requestMinutesSignature(d1.minutes.id, AGENT);
    const q2 = await s.svc.requestMinutesSignature(d1.minutes.id, AGENT);
    expect([q1.created, q2.created]).toEqual([true, false]);
    await expect(s.svc.signMinutes(d1.minutes.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.signMinutes(d1.minutes.id, human(M2))).status).toBe('signed');
    await expect(s.svc.signMinutes(d1.minutes.id, HUMAN)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.draftMinutes(meeting.id, 'Po podpisie', AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.requestMinutesSignature(d1.minutes.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.signMinutes('brak', HUMAN)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(s.store.minutes.get(d1.minutes.id)?.body).toBe('Wersja 2');
  });
});

describe('board: wire i definicje', () => {
  it('domyslnie wylaczony, wlaczany BOARD_ENABLED=1', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2027-03-01T10:00:00Z')), inbox: new FakeInboxSink(), audit: new FakeAuditSink() };
    expect(isBoardEnabled({})).toBe(false);
    expect(createBoard({ ...base, env: {} })).toBeUndefined();
    expect(createBoard({ ...base, env: { BOARD_ENABLED: '1' } })?.service).toBeInstanceOf(BoardService);
    expect(new BoardError('INVALID', 'x').name).toBe('BoardError');
  });

  it('proces ma dokladnie jeden krok approval na intent.board.sign; agent tylko z allowlisty', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/board-resolution.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval')).toEqual([{ id: 'approval', kind: 'approval', zone: 'critical', intent_type: BOARD_SIGN_INTENT }]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];
    const a = parse(readFileSync(resolve(ROOT, 'agents/board/board-secretary.yaml'), 'utf8')) as { max_autonomy: number; tools: string[] };
    expect(a.max_autonomy).toBe(1);
    for (const t of a.tools) expect(allow).toContain(t);
  });
});
