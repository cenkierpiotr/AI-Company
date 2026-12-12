import type { Queryable } from '../safety/counter-store.js';
import type { BoardMember, Meeting, Minutes, Resolution, SignatureKind, Vote } from './types.js';

export interface BoardStore {
  /** Idempotentnie po member_ref. */
  insertMember(m: BoardMember): Promise<{ member: BoardMember; created: boolean }>;
  getMember(memberRef: string): Promise<BoardMember | undefined>;
  listMembers(): Promise<BoardMember[]>;
  setMemberActive(memberRef: string, active: boolean): Promise<BoardMember | undefined>;
  /** Idempotentnie po (rok, tytul): zwraca istniejaca uchwale; numer RRRR/NNN nadaje sklep atomowo gdy pusty. */
  insertResolution(r: Omit<Resolution, 'number'>, year: number): Promise<{ resolution: Resolution; created: boolean }>;
  getResolution(id: string): Promise<Resolution | undefined>;
  listResolutions(): Promise<Resolution[]>;
  /** Zmiana statusu z oczekiwanego (atomowo); podpis ustawiany tylko przy przejsciu na signed. */
  transitionResolution(id: string, from: Resolution['status'], to: Resolution['status'], sign?: { by: string; at: string }): Promise<Resolution | undefined>;
  /** Idempotentnie po (uchwala, czlonek); zwraca istniejacy glos gdy juz oddany. */
  insertVote(v: Vote): Promise<{ vote: Vote; created: boolean }>;
  listVotes(resolutionId: string): Promise<Vote[]>;
  /** Idempotentnie po terminie. */
  insertMeeting(m: Meeting): Promise<{ meeting: Meeting; created: boolean }>;
  getMeeting(id: string): Promise<Meeting | undefined>;
  markMeetingHeld(id: string): Promise<Meeting | undefined>;
  /** Jeden protokol na posiedzenie; ponowny szkic nadpisuje tresc tylko w statusie draft. */
  upsertMinutesDraft(m: Minutes): Promise<{ minutes: Minutes; created: boolean } | undefined>;
  getMinutes(id: string): Promise<Minutes | undefined>;
  signMinutes(id: string, by: string, nowIso: string): Promise<Minutes | undefined>;
  markSignatureRequest(subjectId: string, kind: SignatureKind, nowIso: string): Promise<boolean>;
}

export class InMemoryBoardStore implements BoardStore {
  readonly members = new Map<string, BoardMember>();
  readonly resolutions = new Map<string, Resolution>();
  readonly votes = new Map<string, Vote>();
  readonly meetings = new Map<string, Meeting>();
  readonly minutes = new Map<string, Minutes>();
  readonly requests = new Set<string>();

  async insertMember(m: BoardMember): Promise<{ member: BoardMember; created: boolean }> {
    const dup = this.members.get(m.memberRef);
    if (dup) return { member: dup, created: false };
    this.members.set(m.memberRef, m);
    return { member: m, created: true };
  }
  async getMember(memberRef: string): Promise<BoardMember | undefined> {
    return this.members.get(memberRef);
  }
  async listMembers(): Promise<BoardMember[]> {
    return [...this.members.values()];
  }
  async setMemberActive(memberRef: string, active: boolean): Promise<BoardMember | undefined> {
    const cur = this.members.get(memberRef);
    if (!cur) return undefined;
    const next = { ...cur, active };
    this.members.set(memberRef, next);
    return next;
  }
  async insertResolution(r: Omit<Resolution, 'number'>, year: number): Promise<{ resolution: Resolution; created: boolean }> {
    const dup = [...this.resolutions.values()].find((x) => x.number.startsWith(`${year}/`) && x.title === r.title);
    if (dup) return { resolution: dup, created: false };
    const seq = [...this.resolutions.values()].filter((x) => x.number.startsWith(`${year}/`)).length + 1;
    const full: Resolution = { ...r, number: `${year}/${String(seq).padStart(3, '0')}` };
    this.resolutions.set(full.id, full);
    return { resolution: full, created: true };
  }
  async getResolution(id: string): Promise<Resolution | undefined> {
    return this.resolutions.get(id);
  }
  async listResolutions(): Promise<Resolution[]> {
    return [...this.resolutions.values()].sort((a, b) => a.number.localeCompare(b.number));
  }
  async transitionResolution(id: string, from: Resolution['status'], to: Resolution['status'], sign?: { by: string; at: string }): Promise<Resolution | undefined> {
    const cur = this.resolutions.get(id);
    if (!cur || cur.status !== from) return undefined;
    const next: Resolution = { ...cur, status: to, signedBy: sign?.by ?? cur.signedBy, signedAt: sign?.at ?? cur.signedAt };
    this.resolutions.set(id, next);
    return next;
  }
  async insertVote(v: Vote): Promise<{ vote: Vote; created: boolean }> {
    const key = `${v.resolutionId}|${v.memberRef}`;
    const dup = this.votes.get(key);
    if (dup) return { vote: dup, created: false };
    this.votes.set(key, v);
    return { vote: v, created: true };
  }
  async listVotes(resolutionId: string): Promise<Vote[]> {
    return [...this.votes.values()].filter((x) => x.resolutionId === resolutionId);
  }
  async insertMeeting(m: Meeting): Promise<{ meeting: Meeting; created: boolean }> {
    const dup = [...this.meetings.values()].find((x) => x.scheduledAt === m.scheduledAt);
    if (dup) return { meeting: dup, created: false };
    this.meetings.set(m.id, m);
    return { meeting: m, created: true };
  }
  async getMeeting(id: string): Promise<Meeting | undefined> {
    return this.meetings.get(id);
  }
  async markMeetingHeld(id: string): Promise<Meeting | undefined> {
    const cur = this.meetings.get(id);
    if (!cur) return undefined;
    const next = { ...cur, status: 'held' as const };
    this.meetings.set(id, next);
    return next;
  }
  async upsertMinutesDraft(m: Minutes): Promise<{ minutes: Minutes; created: boolean } | undefined> {
    const cur = [...this.minutes.values()].find((x) => x.meetingId === m.meetingId);
    if (!cur) {
      this.minutes.set(m.id, m);
      return { minutes: m, created: true };
    }
    if (cur.status !== 'draft') return undefined;
    const next = { ...cur, body: m.body };
    this.minutes.set(cur.id, next);
    return { minutes: next, created: false };
  }
  async getMinutes(id: string): Promise<Minutes | undefined> {
    return this.minutes.get(id);
  }
  async signMinutes(id: string, by: string, nowIso: string): Promise<Minutes | undefined> {
    const cur = this.minutes.get(id);
    if (!cur || cur.status !== 'draft') return undefined;
    const next: Minutes = { ...cur, status: 'signed', signedBy: by, signedAt: nowIso };
    this.minutes.set(id, next);
    return next;
  }
  async markSignatureRequest(subjectId: string, kind: SignatureKind): Promise<boolean> {
    const k = `${subjectId}|${kind}`;
    if (this.requests.has(k)) return false;
    this.requests.add(k);
    return true;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));

const toMember = (r: Record<string, unknown>): BoardMember => ({ memberRef: String(r['member_ref']), active: Boolean(r['active']), createdAt: iso(r['created_at']) });
const toResolution = (r: Record<string, unknown>): Resolution => ({
  id: String(r['id']),
  number: String(r['number']),
  title: String(r['title']),
  body: String(r['body']),
  status: String(r['status']) as Resolution['status'],
  signedBy: strOrNull(r['signed_by']),
  signedAt: isoOrNull(r['signed_at']),
  createdAt: iso(r['created_at']),
});
const toVote = (r: Record<string, unknown>): Vote => ({ resolutionId: String(r['resolution_id']), memberRef: String(r['member_ref']), choice: String(r['choice']) as Vote['choice'], castAt: iso(r['cast_at']) });
const toMeeting = (r: Record<string, unknown>): Meeting => ({ id: String(r['id']), scheduledAt: iso(r['scheduled_at']), agenda: String(r['agenda']), status: String(r['status']) as Meeting['status'], createdAt: iso(r['created_at']) });
const toMinutes = (r: Record<string, unknown>): Minutes => ({
  id: String(r['id']),
  meetingId: String(r['meeting_id']),
  body: String(r['body']),
  status: String(r['status']) as Minutes['status'],
  signedBy: strOrNull(r['signed_by']),
  signedAt: isoOrNull(r['signed_at']),
  createdAt: iso(r['created_at']),
});

export class PgBoardStore implements BoardStore {
  constructor(private readonly db: Queryable) {}

  async insertMember(m: BoardMember): Promise<{ member: BoardMember; created: boolean }> {
    const ins = await this.db.query('INSERT INTO board_members (member_ref, active, created_at) VALUES ($1, $2, $3) ON CONFLICT (member_ref) DO NOTHING RETURNING *', [m.memberRef, m.active, m.createdAt]);
    if (ins.rows[0]) return { member: toMember(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM board_members WHERE member_ref = $1', [m.memberRef]);
    return { member: toMember(ex.rows[0] ?? {}), created: false };
  }
  async getMember(memberRef: string): Promise<BoardMember | undefined> {
    const r = (await this.db.query('SELECT * FROM board_members WHERE member_ref = $1', [memberRef])).rows[0];
    return r ? toMember(r) : undefined;
  }
  async listMembers(): Promise<BoardMember[]> {
    return (await this.db.query('SELECT * FROM board_members ORDER BY created_at')).rows.map(toMember);
  }
  async setMemberActive(memberRef: string, active: boolean): Promise<BoardMember | undefined> {
    const r = (await this.db.query('UPDATE board_members SET active = $2 WHERE member_ref = $1 RETURNING *', [memberRef, active])).rows[0];
    return r ? toMember(r) : undefined;
  }
  async insertResolution(r: Omit<Resolution, 'number'>, year: number): Promise<{ resolution: Resolution; created: boolean }> {
    const dup = (await this.db.query("SELECT * FROM board_resolutions WHERE number LIKE $1 AND title = $2", [`${year}/%`, r.title])).rows[0];
    if (dup) return { resolution: toResolution(dup), created: false };
    // Numer nadawany w jednej instrukcji; kolizja (UNIQUE number) = ponowna proba przez wywolujacego (ON CONFLICT DO NOTHING + SELECT).
    const ins = await this.db.query(
      `INSERT INTO board_resolutions (id, number, title, body, status, created_at)
       SELECT $1, $2 || '/' || lpad((count(*) + 1)::text, 3, '0'), $3, $4, $5, $6 FROM board_resolutions WHERE number LIKE $7
       ON CONFLICT (number) DO NOTHING RETURNING *`,
      [r.id, String(year), r.title, r.body, r.status, r.createdAt, `${year}/%`],
    );
    if (ins.rows[0]) return { resolution: toResolution(ins.rows[0]), created: true };
    const again = (await this.db.query('SELECT * FROM board_resolutions WHERE number LIKE $1 AND title = $2', [`${year}/%`, r.title])).rows[0];
    return { resolution: toResolution(again ?? {}), created: false };
  }
  async getResolution(id: string): Promise<Resolution | undefined> {
    const r = (await this.db.query('SELECT * FROM board_resolutions WHERE id = $1', [id])).rows[0];
    return r ? toResolution(r) : undefined;
  }
  async listResolutions(): Promise<Resolution[]> {
    return (await this.db.query('SELECT * FROM board_resolutions ORDER BY number')).rows.map(toResolution);
  }
  async transitionResolution(id: string, from: Resolution['status'], to: Resolution['status'], sign?: { by: string; at: string }): Promise<Resolution | undefined> {
    const r = (await this.db.query('UPDATE board_resolutions SET status = $3, signed_by = COALESCE($4, signed_by), signed_at = COALESCE($5, signed_at) WHERE id = $1 AND status = $2 RETURNING *', [id, from, to, sign?.by ?? null, sign?.at ?? null])).rows[0];
    return r ? toResolution(r) : undefined;
  }
  async insertVote(v: Vote): Promise<{ vote: Vote; created: boolean }> {
    const ins = await this.db.query('INSERT INTO board_votes (resolution_id, member_ref, choice, cast_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING *', [v.resolutionId, v.memberRef, v.choice, v.castAt]);
    if (ins.rows[0]) return { vote: toVote(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM board_votes WHERE resolution_id = $1 AND member_ref = $2', [v.resolutionId, v.memberRef]);
    return { vote: toVote(ex.rows[0] ?? {}), created: false };
  }
  async listVotes(resolutionId: string): Promise<Vote[]> {
    return (await this.db.query('SELECT * FROM board_votes WHERE resolution_id = $1 ORDER BY cast_at', [resolutionId])).rows.map(toVote);
  }
  async insertMeeting(m: Meeting): Promise<{ meeting: Meeting; created: boolean }> {
    const ins = await this.db.query('INSERT INTO board_meetings (id, scheduled_at, agenda, status, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (scheduled_at) DO NOTHING RETURNING *', [m.id, m.scheduledAt, m.agenda, m.status, m.createdAt]);
    if (ins.rows[0]) return { meeting: toMeeting(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM board_meetings WHERE scheduled_at = $1', [m.scheduledAt]);
    return { meeting: toMeeting(ex.rows[0] ?? {}), created: false };
  }
  async getMeeting(id: string): Promise<Meeting | undefined> {
    const r = (await this.db.query('SELECT * FROM board_meetings WHERE id = $1', [id])).rows[0];
    return r ? toMeeting(r) : undefined;
  }
  async markMeetingHeld(id: string): Promise<Meeting | undefined> {
    const r = (await this.db.query("UPDATE board_meetings SET status = 'held' WHERE id = $1 RETURNING *", [id])).rows[0];
    return r ? toMeeting(r) : undefined;
  }
  async upsertMinutesDraft(m: Minutes): Promise<{ minutes: Minutes; created: boolean } | undefined> {
    const ins = await this.db.query('INSERT INTO board_minutes (id, meeting_id, body, status, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (meeting_id) DO NOTHING RETURNING *', [m.id, m.meetingId, m.body, 'draft', m.createdAt]);
    if (ins.rows[0]) return { minutes: toMinutes(ins.rows[0]), created: true };
    const upd = (await this.db.query("UPDATE board_minutes SET body = $2 WHERE meeting_id = $1 AND status = 'draft' RETURNING *", [m.meetingId, m.body])).rows[0];
    return upd ? { minutes: toMinutes(upd), created: false } : undefined;
  }
  async getMinutes(id: string): Promise<Minutes | undefined> {
    const r = (await this.db.query('SELECT * FROM board_minutes WHERE id = $1', [id])).rows[0];
    return r ? toMinutes(r) : undefined;
  }
  async signMinutes(id: string, by: string, nowIso: string): Promise<Minutes | undefined> {
    const r = (await this.db.query("UPDATE board_minutes SET status = 'signed', signed_by = $2, signed_at = $3 WHERE id = $1 AND status = 'draft' RETURNING *", [id, by, nowIso])).rows[0];
    return r ? toMinutes(r) : undefined;
  }
  async markSignatureRequest(subjectId: string, kind: SignatureKind, nowIso: string): Promise<boolean> {
    const r = await this.db.query('INSERT INTO board_signature_requests (subject_id, kind, created_at) VALUES ($1, $2, $3) ON CONFLICT DO NOTHING RETURNING kind', [subjectId, kind, nowIso]);
    return r.rows.length > 0;
  }
}
