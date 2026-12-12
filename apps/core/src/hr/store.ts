import type { Queryable } from '../safety/counter-store.js';
import type { Candidate, CandidateStatus, Interview, LeaveRequest, OnboardingItem, OnboardingRow, Position, Recommendation } from './types.js';

export interface HrStore {
  insertPosition(p: Position): Promise<void>;
  getPosition(id: string): Promise<Position | undefined>;
  /** Idempotentnie po (positionId, personRef): zwraca istniejacego kandydata zamiast duplikatu. */
  insertCandidate(c: Candidate): Promise<{ candidate: Candidate; created: boolean }>;
  getCandidate(id: string): Promise<Candidate | undefined>;
  updateCandidate(id: string, patch: Partial<Pick<Candidate, 'status' | 'recommendation' | 'decidedBy'>>): Promise<Candidate | undefined>;
  /** Anonimizuje (personRef=null, status anonymized) kandydatow z retencja <= nowIso, poza zatrudnionymi. Zwraca liczbe. */
  anonymizeExpired(nowIso: string): Promise<number>;
  /** RODO: anonimizuje wszystkie rekordy kandydata o danym personRef (rowniez zatrudnione). */
  anonymizeByPerson(personRef: string, nowIso: string): Promise<number>;
  insertInterview(i: Interview): Promise<{ interview: Interview; created: boolean }>;
  listInterviews(candidateId: string): Promise<Interview[]>;
  /** Idempotentnie: checklista powstaje raz na osobe. */
  insertOnboarding(rows: OnboardingRow[]): Promise<{ rows: OnboardingRow[]; created: boolean }>;
  completeOnboardingItem(personId: string, item: OnboardingItem, nowIso: string): Promise<OnboardingRow | undefined>;
  listOnboarding(personId: string): Promise<OnboardingRow[]>;
  insertLeave(l: LeaveRequest): Promise<{ leave: LeaveRequest; created: boolean }>;
  getLeave(id: string): Promise<LeaveRequest | undefined>;
  decideLeave(id: string, status: 'approved' | 'rejected', by: string, nowIso: string): Promise<LeaveRequest | undefined>;
  /** RODO: usuwa wnioski urlopowe i checklisty osoby (personId). Zwraca liczbe usunietych wierszy. */
  eraseEmployeeData(personId: string): Promise<number>;
}

export class InMemoryHrStore implements HrStore {
  readonly positions = new Map<string, Position>();
  readonly candidates = new Map<string, Candidate>();
  readonly interviews = new Map<string, Interview>();
  readonly onboarding: OnboardingRow[] = [];
  readonly leaves = new Map<string, LeaveRequest>();

  async insertPosition(p: Position): Promise<void> {
    this.positions.set(p.id, p);
  }
  async getPosition(id: string): Promise<Position | undefined> {
    return this.positions.get(id);
  }
  async insertCandidate(c: Candidate): Promise<{ candidate: Candidate; created: boolean }> {
    if (c.personRef !== null) {
      const dup = [...this.candidates.values()].find((x) => x.positionId === c.positionId && x.personRef === c.personRef);
      if (dup) return { candidate: dup, created: false };
    }
    this.candidates.set(c.id, c);
    return { candidate: c, created: true };
  }
  async getCandidate(id: string): Promise<Candidate | undefined> {
    return this.candidates.get(id);
  }
  async updateCandidate(id: string, patch: Partial<Pick<Candidate, 'status' | 'recommendation' | 'decidedBy'>>): Promise<Candidate | undefined> {
    const cur = this.candidates.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...patch };
    this.candidates.set(id, next);
    return next;
  }
  private anonymize(c: Candidate, nowIso: string): void {
    this.candidates.set(c.id, { ...c, personRef: null, status: 'anonymized', recommendation: null, decidedBy: null, anonymizedAt: nowIso });
  }
  async anonymizeExpired(nowIso: string): Promise<number> {
    let n = 0;
    for (const c of [...this.candidates.values()]) {
      if (c.status !== 'anonymized' && c.status !== 'hired' && Date.parse(c.retentionUntil) <= Date.parse(nowIso)) {
        this.anonymize(c, nowIso);
        n += 1;
      }
    }
    return n;
  }
  async anonymizeByPerson(personRef: string, nowIso: string): Promise<number> {
    let n = 0;
    for (const c of [...this.candidates.values()]) {
      if (c.personRef === personRef) {
        this.anonymize(c, nowIso);
        n += 1;
      }
    }
    return n;
  }
  async insertInterview(i: Interview): Promise<{ interview: Interview; created: boolean }> {
    const dup = [...this.interviews.values()].find((x) => x.candidateId === i.candidateId && x.slotAt === i.slotAt);
    if (dup) return { interview: dup, created: false };
    this.interviews.set(i.id, i);
    return { interview: i, created: true };
  }
  async listInterviews(candidateId: string): Promise<Interview[]> {
    return [...this.interviews.values()].filter((x) => x.candidateId === candidateId);
  }
  async insertOnboarding(rows: OnboardingRow[]): Promise<{ rows: OnboardingRow[]; created: boolean }> {
    const personId = rows[0]?.personId;
    const existing = this.onboarding.filter((r) => r.personId === personId);
    if (existing.length > 0) return { rows: existing, created: false };
    this.onboarding.push(...rows);
    return { rows, created: true };
  }
  async completeOnboardingItem(personId: string, item: OnboardingItem, nowIso: string): Promise<OnboardingRow | undefined> {
    const idx = this.onboarding.findIndex((r) => r.personId === personId && r.item === item);
    const cur = this.onboarding[idx];
    if (!cur) return undefined;
    const next: OnboardingRow = { ...cur, status: 'done', completedAt: cur.completedAt ?? nowIso };
    this.onboarding[idx] = next;
    return next;
  }
  async listOnboarding(personId: string): Promise<OnboardingRow[]> {
    return this.onboarding.filter((r) => r.personId === personId);
  }
  async insertLeave(l: LeaveRequest): Promise<{ leave: LeaveRequest; created: boolean }> {
    const dup = [...this.leaves.values()].find((x) => x.personId === l.personId && x.fromDate === l.fromDate && x.toDate === l.toDate);
    if (dup) return { leave: dup, created: false };
    this.leaves.set(l.id, l);
    return { leave: l, created: true };
  }
  async getLeave(id: string): Promise<LeaveRequest | undefined> {
    return this.leaves.get(id);
  }
  async decideLeave(id: string, status: 'approved' | 'rejected', by: string, nowIso: string): Promise<LeaveRequest | undefined> {
    const cur = this.leaves.get(id);
    if (!cur || cur.status !== 'requested') return undefined;
    const next = { ...cur, status, decidedBy: by, decidedAt: nowIso };
    this.leaves.set(id, next);
    return next;
  }
  async eraseEmployeeData(personId: string): Promise<number> {
    let n = 0;
    for (const [id, l] of [...this.leaves]) {
      if (l.personId === personId) {
        this.leaves.delete(id);
        n += 1;
      }
    }
    for (let i = this.onboarding.length - 1; i >= 0; i -= 1) {
      if (this.onboarding[i]?.personId === personId) {
        this.onboarding.splice(i, 1);
        n += 1;
      }
    }
    return n;
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const isoOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : iso(v));
const dateOnly = (v: unknown): string => (v instanceof Date ? v.toISOString().slice(0, 10) : String(v).slice(0, 10));
const strOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

const toCandidate = (r: Record<string, unknown>): Candidate => ({
  id: String(r['id']),
  positionId: String(r['position_id']),
  personRef: strOrNull(r['person_ref']),
  legalBasis: String(r['legal_basis']) as Candidate['legalBasis'],
  retentionUntil: iso(r['retention_until']),
  status: String(r['status']) as CandidateStatus,
  recommendation: strOrNull(r['recommendation']) as Recommendation | null,
  decidedBy: strOrNull(r['decided_by']),
  registeredAt: iso(r['registered_at']),
  anonymizedAt: isoOrNull(r['anonymized_at']),
});
const toLeave = (r: Record<string, unknown>): LeaveRequest => ({
  id: String(r['id']),
  personId: String(r['person_id']),
  fromDate: dateOnly(r['from_date']),
  toDate: dateOnly(r['to_date']),
  status: String(r['status']) as LeaveRequest['status'],
  decidedBy: strOrNull(r['decided_by']),
  createdAt: iso(r['created_at']),
  decidedAt: isoOrNull(r['decided_at']),
});
const toOnboarding = (r: Record<string, unknown>): OnboardingRow => ({
  personId: String(r['person_id']),
  item: String(r['item']) as OnboardingItem,
  status: String(r['status']) as 'todo' | 'done',
  createdAt: iso(r['created_at']),
  completedAt: isoOrNull(r['completed_at']),
});
const toInterview = (r: Record<string, unknown>): Interview => ({
  id: String(r['id']),
  candidateId: String(r['candidate_id']),
  slotAt: iso(r['slot_at']),
  status: String(r['status']) as Interview['status'],
  createdAt: iso(r['created_at']),
});

export class PgHrStore implements HrStore {
  constructor(private readonly db: Queryable) {}

  async insertPosition(p: Position): Promise<void> {
    await this.db.query('INSERT INTO hr_positions (id, title, status, opened_at) VALUES ($1, $2, $3, $4)', [p.id, p.title, p.status, p.openedAt]);
  }
  async getPosition(id: string): Promise<Position | undefined> {
    const r = (await this.db.query('SELECT id, title, status, opened_at FROM hr_positions WHERE id = $1', [id])).rows[0];
    return r ? { id: String(r['id']), title: String(r['title']), status: String(r['status']) as Position['status'], openedAt: iso(r['opened_at']) } : undefined;
  }
  async insertCandidate(c: Candidate): Promise<{ candidate: Candidate; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO hr_candidates (id, position_id, person_ref, legal_basis, retention_until, status, registered_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7) ON CONFLICT DO NOTHING RETURNING *`,
      [c.id, c.positionId, c.personRef, c.legalBasis, c.retentionUntil, c.status, c.registeredAt],
    );
    if (ins.rows[0]) return { candidate: toCandidate(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM hr_candidates WHERE position_id = $1 AND person_ref = $2', [c.positionId, c.personRef]);
    return { candidate: toCandidate(ex.rows[0] ?? {}), created: false };
  }
  async getCandidate(id: string): Promise<Candidate | undefined> {
    const r = (await this.db.query('SELECT * FROM hr_candidates WHERE id = $1', [id])).rows[0];
    return r ? toCandidate(r) : undefined;
  }
  async updateCandidate(id: string, patch: Partial<Pick<Candidate, 'status' | 'recommendation' | 'decidedBy'>>): Promise<Candidate | undefined> {
    const cur = await this.getCandidate(id);
    if (!cur) return undefined;
    const n = { ...cur, ...patch };
    const r = (await this.db.query('UPDATE hr_candidates SET status = $2, recommendation = $3, decided_by = $4 WHERE id = $1 RETURNING *', [id, n.status, n.recommendation, n.decidedBy])).rows[0];
    return r ? toCandidate(r) : undefined;
  }
  async anonymizeExpired(nowIso: string): Promise<number> {
    const r = await this.db.query(
      `UPDATE hr_candidates SET person_ref = NULL, status = 'anonymized', recommendation = NULL, decided_by = NULL, anonymized_at = $1
       WHERE status NOT IN ('anonymized', 'hired') AND retention_until <= $1 RETURNING id`,
      [nowIso],
    );
    return r.rows.length;
  }
  async anonymizeByPerson(personRef: string, nowIso: string): Promise<number> {
    const r = await this.db.query(
      `UPDATE hr_candidates SET person_ref = NULL, status = 'anonymized', recommendation = NULL, decided_by = NULL, anonymized_at = $2
       WHERE person_ref = $1 RETURNING id`,
      [personRef, nowIso],
    );
    return r.rows.length;
  }
  async insertInterview(i: Interview): Promise<{ interview: Interview; created: boolean }> {
    const ins = await this.db.query(
      'INSERT INTO hr_interviews (id, candidate_id, slot_at, status, created_at) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (candidate_id, slot_at) DO NOTHING RETURNING *',
      [i.id, i.candidateId, i.slotAt, i.status, i.createdAt],
    );
    if (ins.rows[0]) return { interview: toInterview(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM hr_interviews WHERE candidate_id = $1 AND slot_at = $2', [i.candidateId, i.slotAt]);
    return { interview: toInterview(ex.rows[0] ?? {}), created: false };
  }
  async listInterviews(candidateId: string): Promise<Interview[]> {
    return (await this.db.query('SELECT * FROM hr_interviews WHERE candidate_id = $1 ORDER BY slot_at', [candidateId])).rows.map(toInterview);
  }
  async insertOnboarding(rows: OnboardingRow[]): Promise<{ rows: OnboardingRow[]; created: boolean }> {
    const personId = rows[0]?.personId;
    let created = false;
    for (const r of rows) {
      const ins = await this.db.query(
        'INSERT INTO hr_onboarding_items (person_id, item, status, created_at) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING RETURNING item',
        [r.personId, r.item, r.status, r.createdAt],
      );
      if (ins.rows.length > 0) created = true;
    }
    return { rows: personId ? await this.listOnboarding(personId) : [], created };
  }
  async completeOnboardingItem(personId: string, item: OnboardingItem, nowIso: string): Promise<OnboardingRow | undefined> {
    const r = (
      await this.db.query("UPDATE hr_onboarding_items SET status = 'done', completed_at = COALESCE(completed_at, $3) WHERE person_id = $1 AND item = $2 RETURNING *", [personId, item, nowIso])
    ).rows[0];
    return r ? toOnboarding(r) : undefined;
  }
  async listOnboarding(personId: string): Promise<OnboardingRow[]> {
    return (await this.db.query('SELECT * FROM hr_onboarding_items WHERE person_id = $1 ORDER BY item', [personId])).rows.map(toOnboarding);
  }
  async insertLeave(l: LeaveRequest): Promise<{ leave: LeaveRequest; created: boolean }> {
    const ins = await this.db.query(
      `INSERT INTO hr_leave_requests (id, person_id, from_date, to_date, status, created_at) VALUES ($1, $2, $3, $4, $5, $6)
       ON CONFLICT (person_id, from_date, to_date) DO NOTHING RETURNING *`,
      [l.id, l.personId, l.fromDate, l.toDate, l.status, l.createdAt],
    );
    if (ins.rows[0]) return { leave: toLeave(ins.rows[0]), created: true };
    const ex = await this.db.query('SELECT * FROM hr_leave_requests WHERE person_id = $1 AND from_date = $2 AND to_date = $3', [l.personId, l.fromDate, l.toDate]);
    return { leave: toLeave(ex.rows[0] ?? {}), created: false };
  }
  async getLeave(id: string): Promise<LeaveRequest | undefined> {
    const r = (await this.db.query('SELECT * FROM hr_leave_requests WHERE id = $1', [id])).rows[0];
    return r ? toLeave(r) : undefined;
  }
  async decideLeave(id: string, status: 'approved' | 'rejected', by: string, nowIso: string): Promise<LeaveRequest | undefined> {
    const r = (await this.db.query("UPDATE hr_leave_requests SET status = $2, decided_by = $3, decided_at = $4 WHERE id = $1 AND status = 'requested' RETURNING *", [id, status, by, nowIso])).rows[0];
    return r ? toLeave(r) : undefined;
  }
  async eraseEmployeeData(personId: string): Promise<number> {
    const a = await this.db.query('DELETE FROM hr_leave_requests WHERE person_id = $1 RETURNING id', [personId]);
    const b = await this.db.query('DELETE FROM hr_onboarding_items WHERE person_id = $1 RETURNING item', [personId]);
    return a.rows.length + b.rows.length;
  }
}
