import { SystemClock, type ActionCategory, ApprovalLimitInput, ApprovalMode, ApprovalPolicy, ApprovalPolicyInput } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';

// Magazyn polityk akceptacji (ADR-0025). Zapisy wywoluje WYLACZNIE modul administracyjny (approval-policy-admin.ts)
// oraz degradacja w dol (approval-degrade.ts); agent nie ma sciezki zapisu (test statyczny).

export type ChangeKind = 'create' | 'update' | 'disable' | 'restore' | 'preset' | 'degrade' | 'migration';

export interface PolicyHistoryEntry {
  policyId: string;
  version: number;
  changeKind: ChangeKind;
  snapshot: ApprovalPolicyInput;
  changedBy: string | null;
  reason: string;
  changedAt: string;
}

export interface ApprovalLimit extends ApprovalLimitInput {
  id: string;
}

export interface ConsentRecord {
  id: string;
  category: ActionCategory;
  textVersion: string;
  grantedBy: string;
  secondAdmin: string | null;
  reason: string;
  grantedAt: string;
  revokedAt: string | null;
}

export interface AutoActionRecord {
  intentId: string;
  agentId: string;
  category: string;
  mode: 'auto' | 'auto_notify';
  policyId: string | null;
  policyVersion: number | null;
  rule: string;
  correlationId: string;
  amountMinor: bigint | null;
  recipients: number;
  undoDeadline: string | null;
}

export interface StoredAutoAction extends AutoActionRecord {
  id: string;
  status: 'executed' | 'cancelled' | 'failed';
  createdAt: string;
}

export class VersionConflictError extends Error {
  constructor(readonly current: number) {
    super(`Konflikt wersji polityki (aktualna: ${current}).`);
    this.name = 'VersionConflictError';
  }
}

export interface ApprovalPolicyStore {
  listPolicies(): Promise<ApprovalPolicy[]>;
  getPolicy(id: string): Promise<ApprovalPolicy | null>;
  // Tworzy albo aktualizuje wiersz o tym samym kluczu zakresu. expectedVersion (gdy podane) = kontrola optymistyczna.
  savePolicy(input: ApprovalPolicyInput, actor: string, reason: string, kind: ChangeKind, expectedVersion?: number): Promise<ApprovalPolicy>;
  history(policyId: string): Promise<PolicyHistoryEntry[]>;
  // Tryb dla instancji bez zadnego wiersza: auto (swieza) albo require_approval (zmigrowana).
  defaultMode(): Promise<ApprovalMode>;
  enforcementEnabled(): Promise<boolean>;
  listLimits(): Promise<ApprovalLimit[]>;
  saveLimit(input: ApprovalLimitInput, actor: string): Promise<ApprovalLimit>;
  activeConsent(category: ActionCategory): Promise<ConsentRecord | null>;
  grantConsent(c: { category: ActionCategory; textVersion: string; grantedBy: string; secondAdmin: string | null; reason: string }): Promise<ConsentRecord>;
  revokeConsent(category: ActionCategory, actor: string): Promise<boolean>;
  recordAutoAction(a: AutoActionRecord): Promise<void>;
  listAutoActions(limit: number): Promise<StoredAutoAction[]>;
  // Liczba i suma akcji automatycznych od chwili since (do limitow).
  autoUsageSince(agentId: string, category: string | null, sinceMs: number): Promise<{ count: number; amountMinor: bigint }>;
}

const sameKey = (a: ApprovalPolicyInput, b: ApprovalPolicyInput): boolean =>
  a.scope === b.scope && a.category === b.category && a.agent_id === b.agent_id && a.department === b.department &&
  a.amount_from_minor === b.amount_from_minor && JSON.stringify(a.condition) === JSON.stringify(b.condition);

export class InMemoryApprovalPolicyStore implements ApprovalPolicyStore {
  readonly policies = new Map<string, ApprovalPolicy>();
  readonly historyRows: PolicyHistoryEntry[] = [];
  readonly limits = new Map<string, ApprovalLimit>();
  readonly consents: ConsentRecord[] = [];
  readonly autoActions: StoredAutoAction[] = [];
  fallback: ApprovalMode = 'auto';
  enforcement = true;
  writes = 0;
  constructor(private readonly nowMs: () => number = () => new SystemClock().nowMs()) {}

  async listPolicies(): Promise<ApprovalPolicy[]> {
    return [...this.policies.values()];
  }
  async getPolicy(id: string): Promise<ApprovalPolicy | null> {
    return this.policies.get(id) ?? null;
  }
  async savePolicy(input: ApprovalPolicyInput, actor: string, reason: string, kind: ChangeKind, expectedVersion?: number): Promise<ApprovalPolicy> {
    this.writes += 1;
    const existing = [...this.policies.values()].find((p) => sameKey(p, input));
    if (existing && expectedVersion !== undefined && existing.version !== expectedVersion) throw new VersionConflictError(existing.version);
    if (!existing && expectedVersion !== undefined && expectedVersion !== 0) throw new VersionConflictError(0);
    const row: ApprovalPolicy = {
      ...input,
      id: existing?.id ?? randomUUID(),
      version: (existing?.version ?? 0) + 1,
      set_by: actor,
      reason,
      set_at: new Date(this.nowMs()).toISOString(),
    };
    this.policies.set(row.id, row);
    const { id: _i, version: _v, set_by: _s, reason: _r, set_at: _a, ...snapshot } = row;
    this.historyRows.push({ policyId: row.id, version: row.version, changeKind: kind, snapshot, changedBy: actor, reason, changedAt: row.set_at });
    return row;
  }
  async history(policyId: string): Promise<PolicyHistoryEntry[]> {
    return this.historyRows.filter((h) => h.policyId === policyId).sort((a, b) => a.version - b.version);
  }
  async defaultMode(): Promise<ApprovalMode> {
    return this.fallback;
  }
  async enforcementEnabled(): Promise<boolean> {
    return this.enforcement;
  }
  async listLimits(): Promise<ApprovalLimit[]> {
    return [...this.limits.values()];
  }
  async saveLimit(input: ApprovalLimitInput): Promise<ApprovalLimit> {
    const key = `${input.agent_id ?? ''}|${input.category ?? ''}`;
    const row = { ...input, id: this.limits.get(key)?.id ?? randomUUID() };
    this.limits.set(key, row);
    return row;
  }
  async activeConsent(category: ActionCategory): Promise<ConsentRecord | null> {
    return [...this.consents].reverse().find((c) => c.category === category && c.revokedAt === null) ?? null;
  }
  async grantConsent(c: { category: ActionCategory; textVersion: string; grantedBy: string; secondAdmin: string | null; reason: string }): Promise<ConsentRecord> {
    const rec: ConsentRecord = { id: randomUUID(), ...c, grantedAt: new Date(this.nowMs()).toISOString(), revokedAt: null };
    this.consents.push(rec);
    return rec;
  }
  async revokeConsent(category: ActionCategory): Promise<boolean> {
    let any = false;
    for (const c of this.consents) if (c.category === category && c.revokedAt === null) { c.revokedAt = new Date(this.nowMs()).toISOString(); any = true; }
    return any;
  }
  async recordAutoAction(a: AutoActionRecord): Promise<void> {
    if (this.autoActions.some((x) => x.intentId === a.intentId)) return;
    this.autoActions.push({ ...a, id: randomUUID(), status: 'executed', createdAt: new Date(this.nowMs()).toISOString() });
  }
  async listAutoActions(limit: number): Promise<StoredAutoAction[]> {
    return this.autoActions.slice(-limit).reverse();
  }
  async autoUsageSince(agentId: string, category: string | null, sinceMs: number): Promise<{ count: number; amountMinor: bigint }> {
    let count = 0;
    let amountMinor = 0n;
    for (const a of this.autoActions) {
      if (a.agentId !== agentId || (category !== null && a.category !== category) || Date.parse(a.createdAt) < sinceMs) continue;
      count += 1;
      amountMinor += a.amountMinor ?? 0n;
    }
    return { count, amountMinor };
  }
}

const iso = (v: unknown): string => (v instanceof Date ? v.toISOString() : String(v));
const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));

function toPolicy(r: Record<string, unknown>): ApprovalPolicy {
  return {
    id: String(r['id']),
    scope: r['scope'] as ApprovalPolicy['scope'],
    category: (r['category'] as ApprovalPolicy['category']) ?? null,
    agent_id: (r['agent_id'] as string | null) ?? null,
    department: (r['department'] as string | null) ?? null,
    amount_from_minor: num(r['amount_from_minor']),
    condition: (r['condition'] as ApprovalPolicy['condition']) ?? {},
    mode: r['mode'] as ApprovalMode,
    notify_channel: (r['notify_channel'] as string | null) ?? null,
    undo_window_sec: Number(r['undo_window_sec']),
    version: Number(r['version']),
    set_by: (r['set_by'] as string | null) ?? null,
    reason: String(r['reason']),
    set_at: iso(r['set_at']),
    enabled: r['enabled'] === true,
  };
}

const COLS = 'id, scope, category, agent_id, department, amount_from_minor, condition, mode, notify_channel, undo_window_sec, version, set_by, reason, set_at, enabled';

export class PgApprovalPolicyStore implements ApprovalPolicyStore {
  constructor(private readonly db: Queryable) {}

  async listPolicies(): Promise<ApprovalPolicy[]> {
    const res = await this.db.query(`SELECT ${COLS} FROM approval_policies ORDER BY set_at, id`);
    return res.rows.map(toPolicy);
  }
  async getPolicy(id: string): Promise<ApprovalPolicy | null> {
    const res = await this.db.query(`SELECT ${COLS} FROM approval_policies WHERE id = $1`, [id]);
    return res.rows[0] ? toPolicy(res.rows[0]) : null;
  }
  async savePolicy(input: ApprovalPolicyInput, actor: string, reason: string, kind: ChangeKind, expectedVersion?: number): Promise<ApprovalPolicy> {
    const keyWhere = `scope = $1 AND category IS NOT DISTINCT FROM $2 AND agent_id IS NOT DISTINCT FROM $3 AND department IS NOT DISTINCT FROM $4
      AND amount_from_minor IS NOT DISTINCT FROM $5 AND condition = $6::jsonb`;
    const keyParams = [input.scope, input.category, input.agent_id, input.department, input.amount_from_minor, JSON.stringify(input.condition)];
    const cur = await this.db.query(`SELECT id, version FROM approval_policies WHERE ${keyWhere} FOR UPDATE`, keyParams);
    const existing = cur.rows[0];
    if (existing && expectedVersion !== undefined && Number(existing['version']) !== expectedVersion) throw new VersionConflictError(Number(existing['version']));
    if (!existing && expectedVersion !== undefined && expectedVersion !== 0) throw new VersionConflictError(0);
    let row: ApprovalPolicy;
    if (existing) {
      const res = await this.db.query(
        `UPDATE approval_policies SET mode = $2, notify_channel = $3, undo_window_sec = $4, enabled = $5, version = version + 1,
                set_by = $6, reason = $7, set_at = now()
         WHERE id = $1 RETURNING ${COLS}`,
        [existing['id'], input.mode, input.notify_channel, input.undo_window_sec, input.enabled, actor, reason],
      );
      row = toPolicy(res.rows[0] as Record<string, unknown>);
    } else {
      const res = await this.db.query(
        `INSERT INTO approval_policies (scope, category, agent_id, department, amount_from_minor, condition, mode, notify_channel, undo_window_sec, enabled, set_by, reason)
         VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8, $9, $10, $11, $12) RETURNING ${COLS}`,
        [...keyParams, input.mode, input.notify_channel, input.undo_window_sec, input.enabled, actor, reason],
      );
      row = toPolicy(res.rows[0] as Record<string, unknown>);
    }
    const { id: _i, version: _v, set_by: _s, reason: _r, set_at: _a, ...snapshot } = row;
    await this.db.query(
      `INSERT INTO approval_policy_history (policy_id, version, change_kind, snapshot, changed_by, reason) VALUES ($1, $2, $3, $4::jsonb, $5, $6)`,
      [row.id, row.version, kind, JSON.stringify(snapshot), actor, reason],
    );
    return row;
  }
  async history(policyId: string): Promise<PolicyHistoryEntry[]> {
    const res = await this.db.query(
      `SELECT policy_id, version, change_kind, snapshot, changed_by, reason, changed_at FROM approval_policy_history WHERE policy_id = $1 ORDER BY version`,
      [policyId],
    );
    return res.rows.map((r) => ({
      policyId: String(r['policy_id']),
      version: Number(r['version']),
      changeKind: r['change_kind'] as ChangeKind,
      snapshot: r['snapshot'] as ApprovalPolicyInput,
      changedBy: (r['changed_by'] as string | null) ?? null,
      reason: String(r['reason']),
      changedAt: iso(r['changed_at']),
    }));
  }
  async defaultMode(): Promise<ApprovalMode> {
    const res = await this.db.query(`SELECT value FROM instance_settings WHERE key = 'approval_default_mode'`);
    // Brak ustawienia = fail closed.
    return res.rows[0]?.['value'] === 'auto' ? 'auto' : 'require_approval';
  }
  async enforcementEnabled(): Promise<boolean> {
    const res = await this.db.query(`SELECT enabled FROM feature_settings WHERE key = 'approval_policies'`);
    return res.rows[0]?.['enabled'] === true;
  }
  async listLimits(): Promise<ApprovalLimit[]> {
    const res = await this.db.query(
      `SELECT id, agent_id, category, max_per_hour, max_per_day, max_amount_per_day_minor, max_recipients_per_action FROM approval_limits ORDER BY set_at, id`,
    );
    return res.rows.map((r) => ({
      id: String(r['id']),
      agent_id: (r['agent_id'] as string | null) ?? null,
      category: (r['category'] as ApprovalLimit['category']) ?? null,
      max_per_hour: num(r['max_per_hour']),
      max_per_day: num(r['max_per_day']),
      max_amount_per_day_minor: num(r['max_amount_per_day_minor']),
      max_recipients_per_action: num(r['max_recipients_per_action']),
    }));
  }
  async saveLimit(input: ApprovalLimitInput, actor: string): Promise<ApprovalLimit> {
    const res = await this.db.query(
      `INSERT INTO approval_limits (agent_id, category, max_per_hour, max_per_day, max_amount_per_day_minor, max_recipients_per_action, set_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       ON CONFLICT (COALESCE(agent_id::text, ''), COALESCE(category, ''))
       DO UPDATE SET max_per_hour = EXCLUDED.max_per_hour, max_per_day = EXCLUDED.max_per_day,
         max_amount_per_day_minor = EXCLUDED.max_amount_per_day_minor, max_recipients_per_action = EXCLUDED.max_recipients_per_action,
         set_by = EXCLUDED.set_by, set_at = now()
       RETURNING id`,
      [input.agent_id, input.category, input.max_per_hour, input.max_per_day, input.max_amount_per_day_minor, input.max_recipients_per_action, actor],
    );
    return { ...input, id: String((res.rows[0] as Record<string, unknown>)['id']) };
  }
  async activeConsent(category: ActionCategory): Promise<ConsentRecord | null> {
    const res = await this.db.query(
      `SELECT id, category, text_version, granted_by, second_admin, reason, granted_at, revoked_at FROM approval_consents
       WHERE category = $1 AND revoked_at IS NULL ORDER BY granted_at DESC LIMIT 1`,
      [category],
    );
    const r = res.rows[0];
    if (!r) return null;
    return {
      id: String(r['id']), category: r['category'] as ActionCategory, textVersion: String(r['text_version']), grantedBy: String(r['granted_by']),
      secondAdmin: (r['second_admin'] as string | null) ?? null, reason: String(r['reason']), grantedAt: iso(r['granted_at']), revokedAt: null,
    };
  }
  async grantConsent(c: { category: ActionCategory; textVersion: string; grantedBy: string; secondAdmin: string | null; reason: string }): Promise<ConsentRecord> {
    const res = await this.db.query(
      `INSERT INTO approval_consents (category, text_version, granted_by, second_admin, reason) VALUES ($1, $2, $3, $4, $5) RETURNING id, granted_at`,
      [c.category, c.textVersion, c.grantedBy, c.secondAdmin, c.reason],
    );
    const r = res.rows[0] as Record<string, unknown>;
    return { id: String(r['id']), ...c, grantedAt: iso(r['granted_at']), revokedAt: null };
  }
  async revokeConsent(category: ActionCategory, actor: string): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE approval_consents SET revoked_by = $2, revoked_at = now() WHERE category = $1 AND revoked_at IS NULL RETURNING id`,
      [category, actor],
    );
    return res.rows.length > 0;
  }
  async recordAutoAction(a: AutoActionRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO approval_auto_actions (intent_id, agent_id, category, mode, policy_id, policy_version, rule, correlation_id, amount_minor, recipients, undo_deadline)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT (intent_id) DO NOTHING`,
      [a.intentId, a.agentId, a.category, a.mode, a.policyId, a.policyVersion, a.rule, a.correlationId, a.amountMinor?.toString() ?? null, a.recipients, a.undoDeadline],
    );
  }
  async listAutoActions(limit: number): Promise<StoredAutoAction[]> {
    const res = await this.db.query(
      `SELECT id, intent_id, agent_id, category, mode, policy_id, policy_version, rule, correlation_id, amount_minor, recipients, undo_deadline, status, created_at
       FROM approval_auto_actions ORDER BY created_at DESC LIMIT $1`,
      [limit],
    );
    return res.rows.map((r) => ({
      id: String(r['id']), intentId: String(r['intent_id']), agentId: String(r['agent_id']), category: String(r['category']),
      mode: r['mode'] as 'auto' | 'auto_notify', policyId: (r['policy_id'] as string | null) ?? null, policyVersion: num(r['policy_version']),
      rule: String(r['rule']), correlationId: String(r['correlation_id']),
      amountMinor: r['amount_minor'] === null || r['amount_minor'] === undefined ? null : BigInt(String(r['amount_minor'])),
      recipients: Number(r['recipients']), undoDeadline: r['undo_deadline'] ? iso(r['undo_deadline']) : null,
      status: r['status'] as StoredAutoAction['status'], createdAt: iso(r['created_at']),
    }));
  }
  async autoUsageSince(agentId: string, category: string | null, sinceMs: number): Promise<{ count: number; amountMinor: bigint }> {
    const res = await this.db.query(
      `SELECT count(*)::int AS c, COALESCE(sum(amount_minor), 0)::text AS s FROM approval_auto_actions
       WHERE agent_id = $1 AND ($2::text IS NULL OR category = $2) AND created_at >= to_timestamp($3 / 1000.0)`,
      [agentId, category, sinceMs],
    );
    const r = res.rows[0] as Record<string, unknown>;
    return { count: Number(r['c']), amountMinor: BigInt(String(r['s'])) };
  }
}
