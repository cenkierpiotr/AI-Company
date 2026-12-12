import { EVT_APPROVAL_DECIDED, type AuditSink, type Clock } from '@acos/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';
import type { MetricOutcome } from './metrics.js';
import type { InboxRecord, InboxStore } from './store.js';

// M2-T08: Batch Approvals wg regul deterministycznych (bez LLM, review:K4, R6).
// Do paczki wchodzi wylacznie pozycja: oczekujaca, poza strefa krytyczna, z taintem trusted (zero skazenia),
// tego samego typu co regula, z kwota <= progu i dostawca z bialej listy. Limit paczki i 5% losowego
// wymuszenia zatwierdzenia pojedynczego ogranicza ryzyko rubber-stampingu.
export const BATCH_LIMIT = 20;
export const FORCE_SINGLE_RATE = 0.05;

export interface BatchRule {
  id: string;
  intentType: string;
  maxAmountMinor: number;
  whitelist: string[];
  createdBy: string;
}

export type NewBatchRule = Omit<BatchRule, 'id'>;

export interface BatchActor {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export type ExceptionReason =
  | 'not_pending'
  | 'zone'
  | 'taint'
  | 'amount'
  | 'vendor'
  | 'no_rule'
  | 'batch_limit'
  | 'random_single';

export interface BatchException {
  approvalId: string;
  reason: ExceptionReason;
}

export interface BatchProposal {
  rule: BatchRule | null;
  batch: { approvalId: string; amountMinor: number; vendor: string }[];
  // Lista wyjatkow wyswietlana osobno: kazda pozycja wymaga decyzji pojedynczej.
  exceptions: BatchException[];
}

export interface BatchRuleStore {
  create(actor: BatchActor, rule: NewBatchRule): Promise<BatchRule>;
  forType(intentType: string): Promise<BatchRule | null>;
}

export class InMemoryBatchRuleStore implements BatchRuleStore {
  private readonly rules: BatchRule[] = [];

  async create(actor: BatchActor, rule: NewBatchRule): Promise<BatchRule> {
    assertAdmin(actor);
    if (!Number.isInteger(rule.maxAmountMinor) || rule.maxAmountMinor < 0) throw new Error('max_amount_minor musi byc liczba calkowita >= 0');
    const row: BatchRule = { ...rule, whitelist: [...rule.whitelist], id: randomUUID() };
    const i = this.rules.findIndex((r) => r.intentType === rule.intentType);
    if (i >= 0) throw new Error(`Regula dla typu ${rule.intentType} juz istnieje`);
    this.rules.push(row);
    return { ...row };
  }

  async forType(intentType: string): Promise<BatchRule | null> {
    const r = this.rules.find((x) => x.intentType === intentType);
    return r ? { ...r, whitelist: [...r.whitelist] } : null;
  }
}

export class PgBatchRuleStore implements BatchRuleStore {
  constructor(private readonly db: Queryable) {}

  async create(actor: BatchActor, rule: NewBatchRule): Promise<BatchRule> {
    assertAdmin(actor);
    const r = await this.db.query(
      `INSERT INTO batch_rules (intent_type, max_amount_minor, whitelist, created_by) VALUES ($1, $2, $3::jsonb, $4) RETURNING id`,
      [rule.intentType, rule.maxAmountMinor, JSON.stringify(rule.whitelist), rule.createdBy],
    );
    return { ...rule, whitelist: [...rule.whitelist], id: String(r.rows[0]!['id']) };
  }

  async forType(intentType: string): Promise<BatchRule | null> {
    const r = await this.db.query(
      'SELECT id, intent_type, max_amount_minor, whitelist, created_by FROM batch_rules WHERE intent_type = $1',
      [intentType],
    );
    const x = r.rows[0];
    if (!x) return null;
    const wl = x['whitelist'];
    return {
      id: String(x['id']),
      intentType: String(x['intent_type']),
      maxAmountMinor: Number(x['max_amount_minor']),
      whitelist: Array.isArray(wl) ? wl.map(String) : [],
      createdBy: String(x['created_by']),
    };
  }
}

function assertAdmin(actor: BatchActor): void {
  if (actor.role !== 'admin') throw new Error('Reguly batcha moze tworzyc tylko admin');
}

interface Eligible {
  ok: true;
  amountMinor: number;
  vendor: string;
}
type Verdict = Eligible | { ok: false; reason: ExceptionReason };

async function judge(store: InboxStore, rec: InboxRecord, intentType: string, rule: BatchRule | null): Promise<Verdict> {
  if (!rule) return { ok: false, reason: 'no_rule' };
  if (rec.status !== 'pending') return { ok: false, reason: 'not_pending' };
  if (rec.zone === 'critical' || rec.controlItem) return { ok: false, reason: 'zone' };
  if (rec.type !== intentType) return { ok: false, reason: 'no_rule' };
  const d = await store.draft(rec.id);
  // Fail closed: brak szkicu albo jakikolwiek taint inny niz trusted wyklucza z paczki.
  if (!d || d.taint !== 'trusted') return { ok: false, reason: 'taint' };
  const amount = d.payload['amount_minor'];
  if (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 0 || amount > rule.maxAmountMinor) {
    return { ok: false, reason: 'amount' };
  }
  const vendor = d.payload['vendor'];
  if (typeof vendor !== 'string' || !rule.whitelist.includes(vendor)) return { ok: false, reason: 'vendor' };
  return { ok: true, amountMinor: amount, vendor };
}

export interface ProposeDeps {
  store: InboxStore;
  rules: BatchRuleStore;
  rng?: () => number;
}

export async function proposeBatch(deps: ProposeDeps, intentType: string): Promise<BatchProposal> {
  const rng = deps.rng ?? Math.random;
  const rule = await deps.rules.forType(intentType);
  const pending = await deps.store.list({ status: 'pending', limit: 1000 });
  const proposal: BatchProposal = { rule, batch: [], exceptions: [] };
  for (const rec of pending) {
    if (rec.type !== intentType) continue;
    const v = await judge(deps.store, rec, intentType, rule);
    if (!v.ok) {
      proposal.exceptions.push({ approvalId: rec.id, reason: v.reason });
    } else if (rng() < FORCE_SINGLE_RATE) {
      proposal.exceptions.push({ approvalId: rec.id, reason: 'random_single' });
    } else if (proposal.batch.length >= BATCH_LIMIT) {
      proposal.exceptions.push({ approvalId: rec.id, reason: 'batch_limit' });
    } else {
      proposal.batch.push({ approvalId: rec.id, amountMinor: v.amountMinor, vendor: v.vendor });
    }
  }
  return proposal;
}

export interface ApproveBatchDeps {
  store: InboxStore;
  rules: BatchRuleStore;
  audit: AuditSink;
  clock: Clock;
  instanceId: string;
}

export interface ApproveBatchResult {
  approved: string[];
  rejected: BatchException[];
}

const urn = (id: string): string => `urn:uuid:${id}`;

// Serwer NIE ufa liscie z klienta: kazda pozycja jest ponownie oceniana regulami (bez losowania, to etap propozycji).
// Jedna decyzja i jeden wpis audytu na pozycje, atomowo z decyzja (hook).
export async function approveBatch(
  deps: ApproveBatchDeps & { rng?: () => number },
  actor: BatchActor,
  intentType: string,
  approvalIds: readonly string[],
  idempotencyKey: string,
): Promise<ApproveBatchResult> {
  if (actor.role !== 'admin' && actor.role !== 'approver') throw new Error('Wymagana rola admin lub approver');
  if (approvalIds.length > BATCH_LIMIT) throw new Error(`Paczka przekracza limit ${BATCH_LIMIT}`);
  const rule = await deps.rules.forType(intentType);
  const result: ApproveBatchResult = { approved: [], rejected: [] };
  for (const id of new Set(approvalIds)) {
    const rec = await deps.store.get(id);
    if (!rec) {
      result.rejected.push({ approvalId: id, reason: 'not_pending' });
      continue;
    }
    const v = await judge(deps.store, rec, intentType, rule);
    if (!v.ok) {
      result.rejected.push({ approvalId: id, reason: v.reason });
      continue;
    }
    const fingerprint = createHash('sha256').update(`batch-approve:${id}`).digest('hex');
    const out = await deps.store.decide(
      {
        approvalId: id,
        decision: 'approve',
        approverId: actor.id,
        idempotencyKey: `${idempotencyKey}:${id}`,
        fingerprint,
        piiRef: null,
        expandedSections: 0,
        outcome: 'approved' satisfies MetricOutcome,
        subject: EVT_APPROVAL_DECIDED,
        envelope: {
          id: urn(randomUUID()),
          instance: deps.instanceId,
          spec_version: '1',
          schema_version: '1.0.0',
          type: EVT_APPROVAL_DECIDED,
          source: 'core.inbox',
          actor: { kind: 'human', id: actor.id },
          intent_id: urn(rec.intentId),
          causation_depth: 0,
          correlation_id: urn(randomUUID()),
          causation_id: urn(rec.intentId),
          idempotency_key: `approval-decided:${id}`,
          ts: deps.clock.now().toISOString(),
          payload: { approval_id: id, intent_id: rec.intentId, decision: 'approve', zone: rec.zone, status: 'approved_draft' },
          taint: { level: 'trusted', sources: [`human:${actor.id}`] },
        },
      },
      async (decided, tx) => {
        await deps.audit.append(
          {
            actor: { kind: 'human', id: actor.id },
            action: 'inbox.approval.decided',
            meta: { approval_id: decided.id, intent_id: decided.intentId, decision: 'approve', zone: decided.zone, batch: true },
          },
          tx === undefined ? undefined : { tx },
        );
      },
    );
    if (out.kind === 'ok' && !out.replayed) result.approved.push(id);
    else result.rejected.push({ approvalId: id, reason: 'not_pending' });
  }
  return result;
}

export interface ProcessDecision {
  type: string;
  outcome: MetricOutcome;
  controlItem: boolean;
}

export interface EditFreeRate {
  decided: number;
  edit_free: number;
  rate: number;
}

// Odsetek zatwierdzen bez edycji per proces (typ intencji). Wejscie bez identyfikatora osoby.
export function editFreeRateByProcess(rows: readonly ProcessDecision[]): Record<string, EditFreeRate> {
  const acc: Record<string, { decided: number; edit_free: number }> = {};
  for (const r of rows) {
    if (r.controlItem || (r.outcome !== 'approved' && r.outcome !== 'edited')) continue;
    const a = (acc[r.type] ??= { decided: 0, edit_free: 0 });
    a.decided += 1;
    if (r.outcome === 'approved') a.edit_free += 1;
  }
  return Object.fromEntries(
    Object.entries(acc).map(([k, a]) => [k, { ...a, rate: a.decided === 0 ? 0 : a.edit_free / a.decided }]),
  );
}
