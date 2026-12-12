import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { BoardStore } from './store.js';
import { BOARD_AGENT_ID, BOARD_SIGN_INTENT, type BoardMember, type Meeting, type Minutes, type Resolution, type SignatureKind, type Tally, type Vote, type VoteChoice } from './types.js';

export type BoardErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class BoardError extends Error {
  constructor(
    readonly code: BoardErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'BoardError';
  }
}

export interface BoardActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface BoardServiceDeps {
  clock: Clock;
  store: BoardStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CHOICES: readonly VoteChoice[] = ['for', 'against', 'abstain'];

/**
 * Zarzad: uchwaly, glosowania, posiedzenia i protokoly. Agent przygotowuje szkice i prosby;
 * otwarcie i zamkniecie glosowania, glos oraz podpis (uchwaly i protokolu) wylacznie czlowiek.
 */
export class BoardService {
  private readonly id: () => string;
  constructor(private readonly d: BoardServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: BoardActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private mustHuman(actor: BoardActor, what: string): void {
    if (actor.kind !== 'human') throw new BoardError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async mustResolution(id: string): Promise<Resolution> {
    const r = await this.d.store.getResolution(id);
    if (!r) throw new BoardError('NOT_FOUND', 'Nie znaleziono uchwaly.');
    return r;
  }

  async addMember(memberRef: string, actor: BoardActor): Promise<{ member: BoardMember; created: boolean }> {
    this.mustHuman(actor, 'Powolanie czlonka zarzadu');
    if (!UUID_RE.test(memberRef)) throw new BoardError('INVALID', 'Czlonek: identyfikator uuid.');
    const r = await this.d.store.insertMember({ memberRef, active: true, createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'board.member.added', { member_id: memberRef });
    return r;
  }

  async deactivateMember(memberRef: string, actor: BoardActor): Promise<BoardMember> {
    this.mustHuman(actor, 'Odwolanie czlonka zarzadu');
    const m = await this.d.store.setMemberActive(memberRef, false);
    if (!m) throw new BoardError('NOT_FOUND', 'Nie znaleziono czlonka zarzadu.');
    await this.audit(actor, 'board.member.deactivated', { member_id: memberRef });
    return m;
  }

  /** Szkic uchwaly (agent lub czlowiek); numer RRRR/NNN nadaje sklep; idempotentny po (rok, tytul). */
  async draftResolution(input: { title: string; body: string }, actor: BoardActor): Promise<{ resolution: Resolution; created: boolean }> {
    const title = input.title.trim();
    const body = input.body.trim();
    if (title.length < 1 || title.length > 200) throw new BoardError('INVALID', 'Tytul uchwaly: 1-200 znakow.');
    if (body.length < 1 || body.length > 8000) throw new BoardError('INVALID', 'Tresc uchwaly: 1-8000 znakow.');
    const year = this.d.clock.now().getUTCFullYear();
    const r = await this.d.store.insertResolution({ id: this.id(), title, body, status: 'draft', signedBy: null, signedAt: null, createdAt: this.nowIso() }, year);
    if (r.created) await this.audit(actor, 'board.resolution.drafted', { resolution_id: r.resolution.id, number: r.resolution.number });
    return r;
  }

  /** Otwarcie glosowania: tylko czlowiek, tylko ze szkicu, wymaga aktywnych czlonkow. */
  async openVoting(resolutionId: string, actor: BoardActor): Promise<Resolution> {
    this.mustHuman(actor, 'Otwarcie glosowania');
    const r = await this.mustResolution(resolutionId);
    if ((await this.activeMembers()).length === 0) throw new BoardError('INVALID', 'Brak aktywnych czlonkow zarzadu.');
    const next = await this.d.store.transitionResolution(r.id, 'draft', 'voting');
    if (!next) throw new BoardError('CONFLICT', 'Uchwala nie jest szkicem.');
    await this.audit(actor, 'board.voting.opened', { resolution_id: r.id });
    return next;
  }

  private async activeMembers(): Promise<BoardMember[]> {
    return (await this.d.store.listMembers()).filter((m) => m.active);
  }

  /** Glos: wylacznie czlowiek bedacy aktywnym czlonkiem (actor.id = czlonek); ten sam glos idempotentny, zmiana glosu = CONFLICT. */
  async castVote(resolutionId: string, choice: VoteChoice, actor: BoardActor): Promise<{ vote: Vote; created: boolean }> {
    this.mustHuman(actor, 'Glosowanie');
    if (!CHOICES.includes(choice)) throw new BoardError('INVALID', 'Glos: for, against lub abstain.');
    const r = await this.mustResolution(resolutionId);
    if (r.status !== 'voting') throw new BoardError('CONFLICT', 'Uchwala nie jest w glosowaniu.');
    const m = await this.d.store.getMember(actor.id);
    if (!m || !m.active) throw new BoardError('FORBIDDEN', 'Glosowac moze tylko aktywny czlonek zarzadu.');
    const res = await this.d.store.insertVote({ resolutionId: r.id, memberRef: actor.id, choice, castAt: this.nowIso() });
    if (!res.created && res.vote.choice !== choice) throw new BoardError('CONFLICT', 'Glos zostal juz oddany i nie mozna go zmienic.');
    if (res.created) await this.audit(actor, 'board.vote.cast', { resolution_id: r.id });
    return res;
  }

  async tally(resolutionId: string): Promise<Tally> {
    const r = await this.mustResolution(resolutionId);
    const active = new Set((await this.activeMembers()).map((m) => m.memberRef));
    const votes = (await this.d.store.listVotes(r.id)).filter((v) => active.has(v.memberRef));
    const count = (c: VoteChoice): number => votes.filter((v) => v.choice === c).length;
    return { for: count('for'), against: count('against'), abstain: count('abstain'), activeMembers: active.size, quorum: votes.length * 2 > active.size };
  }

  /** Zamkniecie glosowania: tylko czlowiek; bez kworum (wiecej niz polowa aktywnych) = CONFLICT; przyjeta gdy za > przeciw. */
  async closeVoting(resolutionId: string, actor: BoardActor): Promise<Resolution> {
    this.mustHuman(actor, 'Zamkniecie glosowania');
    const r = await this.mustResolution(resolutionId);
    if (r.status !== 'voting') throw new BoardError('CONFLICT', 'Uchwala nie jest w glosowaniu.');
    const t = await this.tally(r.id);
    if (!t.quorum) throw new BoardError('CONFLICT', 'Brak kworum: glosowania nie mozna zamknac.');
    const next = await this.d.store.transitionResolution(r.id, 'voting', t.for > t.against ? 'adopted' : 'rejected');
    if (!next) throw new BoardError('CONFLICT', 'Uchwala nie jest w glosowaniu.');
    await this.audit(actor, 'board.voting.closed', { resolution_id: r.id, result: next.status });
    return next;
  }

  private async requestSignature(subjectId: string, kind: SignatureKind, payload: Record<string, unknown>, actor: BoardActor): Promise<{ intentId: string | null; created: boolean }> {
    if (!(await this.d.store.markSignatureRequest(subjectId, kind, this.nowIso()))) return { intentId: null, created: false };
    const intentId = this.id();
    await this.d.inbox.enqueue({ intentId, agentId: actor.kind === 'agent' ? actor.id : BOARD_AGENT_ID, type: BOARD_SIGN_INTENT, requiresContentPreview: true, payload: { kind, ...payload }, taint: 'internal' });
    await this.audit(actor, 'board.signature.requested', { subject_id: subjectId, kind, intent_id: intentId });
    return { intentId, created: true };
  }

  /** Prosba o podpis przyjetej uchwaly (inbox); idempotentna. */
  async requestResolutionSignature(resolutionId: string, actor: BoardActor): Promise<{ intentId: string | null; created: boolean }> {
    const r = await this.mustResolution(resolutionId);
    if (r.status !== 'adopted') throw new BoardError('CONFLICT', 'Podpisac mozna tylko przyjeta uchwale.');
    return this.requestSignature(r.id, 'resolution', { resolution_id: r.id, number: r.number }, actor);
  }

  /** Podpis uchwaly: wylacznie czlowiek, tylko przyjeta; podpisana jest niezmienna. */
  async signResolution(resolutionId: string, actor: BoardActor): Promise<Resolution> {
    this.mustHuman(actor, 'Podpis uchwaly');
    const r = await this.mustResolution(resolutionId);
    const next = await this.d.store.transitionResolution(r.id, 'adopted', 'signed', { by: actor.id, at: this.nowIso() });
    if (!next) throw new BoardError('CONFLICT', 'Podpisac mozna tylko przyjeta, niepodpisana uchwale.');
    await this.audit(actor, 'board.resolution.signed', { resolution_id: r.id });
    return next;
  }

  async scheduleMeeting(input: { scheduledAt: string; agenda: string }, actor: BoardActor): Promise<{ meeting: Meeting; created: boolean }> {
    const ts = Date.parse(input.scheduledAt);
    const agenda = input.agenda.trim();
    if (Number.isNaN(ts)) throw new BoardError('INVALID', 'Termin posiedzenia: poprawna data ISO.');
    if (agenda.length < 1 || agenda.length > 4000) throw new BoardError('INVALID', 'Porzadek obrad: 1-4000 znakow.');
    const r = await this.d.store.insertMeeting({ id: this.id(), scheduledAt: new Date(ts).toISOString(), agenda, status: 'planned', createdAt: this.nowIso() });
    if (r.created) await this.audit(actor, 'board.meeting.scheduled', { meeting_id: r.meeting.id });
    return r;
  }

  async markHeld(meetingId: string, actor: BoardActor): Promise<Meeting> {
    this.mustHuman(actor, 'Potwierdzenie odbycia posiedzenia');
    const m = await this.d.store.markMeetingHeld(meetingId);
    if (!m) throw new BoardError('NOT_FOUND', 'Nie znaleziono posiedzenia.');
    await this.audit(actor, 'board.meeting.held', { meeting_id: m.id });
    return m;
  }

  /** Szkic protokolu po odbytym posiedzeniu; ponowny szkic nadpisuje tresc tylko dopoki nie jest podpisany. */
  async draftMinutes(meetingId: string, body: string, actor: BoardActor): Promise<{ minutes: Minutes; created: boolean }> {
    const text = body.trim();
    if (text.length < 1 || text.length > 20_000) throw new BoardError('INVALID', 'Protokol: 1-20000 znakow.');
    const m = await this.d.store.getMeeting(meetingId);
    if (!m) throw new BoardError('NOT_FOUND', 'Nie znaleziono posiedzenia.');
    if (m.status !== 'held') throw new BoardError('CONFLICT', 'Protokol mozna pisac tylko po odbytym posiedzeniu.');
    const r = await this.d.store.upsertMinutesDraft({ id: this.id(), meetingId: m.id, body: text, status: 'draft', signedBy: null, signedAt: null, createdAt: this.nowIso() });
    if (!r) throw new BoardError('CONFLICT', 'Protokol podpisany jest niezmienny.');
    await this.audit(actor, 'board.minutes.drafted', { minutes_id: r.minutes.id });
    return r;
  }

  async requestMinutesSignature(minutesId: string, actor: BoardActor): Promise<{ intentId: string | null; created: boolean }> {
    const m = await this.d.store.getMinutes(minutesId);
    if (!m) throw new BoardError('NOT_FOUND', 'Nie znaleziono protokolu.');
    if (m.status !== 'draft') throw new BoardError('CONFLICT', 'Protokol juz podpisany.');
    return this.requestSignature(m.id, 'minutes', { minutes_id: m.id, meeting_id: m.meetingId }, actor);
  }

  /** Podpis protokolu: wylacznie czlowiek. */
  async signMinutes(minutesId: string, actor: BoardActor): Promise<Minutes> {
    this.mustHuman(actor, 'Podpis protokolu');
    if (!(await this.d.store.getMinutes(minutesId))) throw new BoardError('NOT_FOUND', 'Nie znaleziono protokolu.');
    const next = await this.d.store.signMinutes(minutesId, actor.id, this.nowIso());
    if (!next) throw new BoardError('CONFLICT', 'Protokol juz podpisany.');
    await this.audit(actor, 'board.minutes.signed', { minutes_id: next.id });
    return next;
  }

  async register(): Promise<Resolution[]> {
    return this.d.store.listResolutions();
  }
}
