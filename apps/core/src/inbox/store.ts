import type { Clock, DecisionKind, InboxStatus, InboxZone, TaintLevel } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { InboxItem, InboxSink } from '../policy/engine.js';
import { shouldAuditSample } from './friction.js';
import type { MetricOutcome, MetricRow } from './metrics.js';
import { assignZone } from './zones.js';

export interface InboxRecord {
  id: string;
  intentId: string;
  agentId: string | null;
  type: string;
  zone: InboxZone;
  status: InboxStatus;
  requiresContentPreview: boolean;
  approverId: string | null;
  createdAt: Date;
  decidedAt: Date | null;
  // T09: pierwsze wyświetlenie szkicu, próbka audytu i pozycja kontrolna (dwie ostatnie nigdy nie wychodzą przez API).
  shownAt: Date | null;
  auditSample: boolean;
  controlItem: boolean;
}

export interface InboxDraftRecord {
  type: string;
  taint: TaintLevel;
  payload: Record<string, unknown>;
}

export interface InboxFilter {
  status?: InboxStatus;
  zone?: InboxZone;
  limit: number;
}

// Agregaty Pulpitu liczone w calosci po stronie magazynu (bez limitu 200 pozycji).
export interface InboxAggregates {
  pendingTotal: number;
  pendingByZone: Record<InboxZone, number>;
  perAgent: { agentId: string; pending: number; decided: number }[];
}

export interface DecideCommand {
  approvalId: string;
  decision: DecisionKind;
  approverId: string;
  idempotencyKey: string;
  fingerprint: string;
  piiRef: string | null;
  expandedSections: number;
  outcome: MetricOutcome;
  // Koperta evt.approval.decided zapisywana do outboxa w tej samej transakcji.
  subject: string;
  envelope: Record<string, unknown>;
}

export type DecideOutcome =
  | { kind: 'ok'; record: InboxRecord; replayed: boolean }
  | { kind: 'not_found' }
  | { kind: 'idempotency_conflict' }
  | { kind: 'already_decided' };

// Wywoływany w transakcji, przed zatwierdzeniem: błąd cofa całą decyzję (audyt nie może zniknąć).
// tx: klient transakcji bazy (Pg) albo undefined (pamięć); audyt dopisuj z opts.tx, by był atomowy z decyzją.
export type DecideHook = (record: InboxRecord, tx?: unknown) => Promise<void>;

export interface InboxStore extends InboxSink {
  list(filter: InboxFilter): Promise<InboxRecord[]>;
  get(id: string): Promise<InboxRecord | null>;
  // Agregaty po calej skrzynce (liczniki oczekujacych, per strefa, per agent); poprawne przy dowolnej liczbie pozycji.
  aggregates(): Promise<InboxAggregates>;
  // Treść szkicu (WYSIWYA). null gdy pozycja nie istnieje; brak danych = pusty payload i taint untrusted.
  draft(id: string): Promise<InboxDraftRecord | null>;
  decide(cmd: DecideCommand, hook: DecideHook): Promise<DecideOutcome>;
  // T09: zapamiętuje pierwsze wyświetlenie szkicu (podstawa pomiaru czasu decyzji i tarcia).
  markShown(id: string): Promise<void>;
  // Czasy (ms) ostatnich zatwierdzeń danego decydenta, wyłącznie do wykrywania serii; nie trafia do raportów.
  recentApprovals(approverId: string, sinceMs: number): Promise<number[]>;
  // Wiersze metryk BEZ identyfikatora osoby.
  metricRows(): Promise<MetricRow[]>;
}

export const statusAfter = (d: DecisionKind): InboxStatus => (d === 'reject' ? 'rejected' : 'approved_draft');

const ZONE_RANK: Record<InboxZone, number> = { critical: 0, attention: 1, routine: 2 };

export function sortInbox(rows: InboxRecord[]): InboxRecord[] {
  return [...rows].sort(
    (a, b) => ZONE_RANK[a.zone] - ZONE_RANK[b.zone] || a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
}

interface OutboxEntry {
  subject: string;
  envelope: Record<string, unknown>;
}

export class InMemoryInboxStore implements InboxStore {
  private rows: InboxRecord[] = [];
  private claims = new Map<string, string>();
  private drafts = new Map<string, InboxDraftRecord>();
  outbox: OutboxEntry[] = [];
  metrics: MetricRow[] = [];
  private readonly rng: () => number;

  constructor(private readonly clock: Clock, opts: { rng?: () => number } = {}) {
    this.rng = opts.rng ?? (() => 1);
  }

  snapshot(): InboxRecord[] {
    return this.rows.map((r) => ({ ...r }));
  }

  async enqueue(item: InboxItem): Promise<void> {
    if (this.rows.some((r) => r.intentId === item.intentId)) return;
    const id = randomUUID();
    this.drafts.set(id, { type: item.type, taint: item.taint ?? 'untrusted', payload: structuredClone(item.payload ?? {}) });
    const zone = assignZone(item);
    this.rows.push({
      id,
      intentId: item.intentId,
      agentId: item.agentId,
      type: item.type,
      zone,
      status: 'pending',
      requiresContentPreview: item.requiresContentPreview,
      approverId: null,
      createdAt: this.clock.now(),
      decidedAt: null,
      shownAt: null,
      auditSample: !item.control && shouldAuditSample(zone, this.rng),
      controlItem: item.control === true,
    });
  }

  async list(f: InboxFilter): Promise<InboxRecord[]> {
    const rows = this.rows.filter((r) => (!f.status || r.status === f.status) && (!f.zone || r.zone === f.zone));
    return sortInbox(rows).slice(0, f.limit).map((r) => ({ ...r }));
  }

  async aggregates(): Promise<InboxAggregates> {
    const pendingByZone: Record<InboxZone, number> = { critical: 0, attention: 0, routine: 0 };
    const agents = new Map<string, { pending: number; decided: number }>();
    let pendingTotal = 0;
    for (const r of this.rows) {
      if (r.status === 'pending') {
        pendingTotal += 1;
        pendingByZone[r.zone] += 1;
      }
      if (!r.agentId) continue;
      const a = agents.get(r.agentId) ?? { pending: 0, decided: 0 };
      if (r.status === 'pending') a.pending += 1;
      else a.decided += 1;
      agents.set(r.agentId, a);
    }
    return { pendingTotal, pendingByZone, perAgent: [...agents.entries()].map(([agentId, v]) => ({ agentId, ...v })) };
  }

  async get(id: string): Promise<InboxRecord | null> {
    const r = this.rows.find((x) => x.id === id);
    return r ? { ...r } : null;
  }

  async draft(id: string): Promise<InboxDraftRecord | null> {
    const d = this.drafts.get(id);
    return d ? { ...d, payload: structuredClone(d.payload) } : null;
  }

  async markShown(id: string): Promise<void> {
    const r = this.rows.find((x) => x.id === id);
    if (r && r.shownAt === null) r.shownAt = this.clock.now();
  }

  async recentApprovals(approverId: string, sinceMs: number): Promise<number[]> {
    return this.rows
      .filter((r) => r.approverId === approverId && r.status === 'approved_draft' && r.decidedAt !== null && r.decidedAt.getTime() >= sinceMs)
      .map((r) => r.decidedAt!.getTime());
  }

  async metricRows(): Promise<MetricRow[]> {
    return this.metrics.map((m) => ({ ...m }));
  }

  async decide(cmd: DecideCommand, hook: DecideHook): Promise<DecideOutcome> {
    const row = this.rows.find((x) => x.id === cmd.approvalId);
    if (!row) return { kind: 'not_found' };
    const claimKey = `approval:${cmd.approvalId}|${cmd.idempotencyKey}`;
    const prior = this.claims.get(claimKey);
    if (prior !== undefined) {
      return prior === cmd.fingerprint
        ? { kind: 'ok', record: { ...row }, replayed: true }
        : { kind: 'idempotency_conflict' };
    }
    if (row.status !== 'pending') return { kind: 'already_decided' };
    const backup = { ...row };
    row.status = statusAfter(cmd.decision);
    row.approverId = cmd.approverId;
    row.decidedAt = this.clock.now();
    try {
      await hook({ ...row });
    } catch (e) {
      Object.assign(row, backup);
      throw e;
    }
    this.claims.set(claimKey, cmd.fingerprint);
    // Pozycja kontrolna nigdy nie wychodzi na zewnątrz: brak wpisu w outboxie.
    if (!row.controlItem) this.outbox.push({ subject: cmd.subject, envelope: cmd.envelope });
    this.metrics.push({
      zone: row.zone,
      shownAt: row.shownAt,
      decidedAt: row.decidedAt,
      expandedSections: cmd.expandedSections,
      outcome: cmd.outcome,
      controlItem: row.controlItem,
      auditSample: row.auditSample,
    });
    return { kind: 'ok', record: { ...row }, replayed: false };
  }
}
