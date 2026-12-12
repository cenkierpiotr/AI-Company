import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable } from './counter-store.js';

export type KillScope = 'global' | 'agent' | 'connector';
export interface KillTarget {
  scope: KillScope;
  targetId?: string;
}
export interface KillSwitchRecord {
  scope: KillScope;
  targetId: string | null;
  engagedBy: string;
  reason: string;
}
export type Actor = { kind: 'human' | 'agent' | 'system'; id: string };

export interface KillSwitchStore {
  engage(t: KillTarget, by: string, reason: string): Promise<void>;
  disengage(t: KillTarget, by: string): Promise<boolean>;
  listActive(): Promise<KillSwitchRecord[]>;
}

export type RiskClass = 'low' | 'medium' | 'critical';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function isUuid(s: string): boolean {
  return UUID_RE.test(s);
}

// Normalizacja identyfikatora/nazwy logicznej: trim, małe litery, zwinięte białe znaki.
export function normalizeAgentRef(s: string): string {
  return s.trim().toLowerCase().replace(/\s+/g, ' ');
}

function normTarget(t: KillTarget): KillTarget {
  return t.targetId === undefined ? t : { scope: t.scope, targetId: normalizeAgentRef(t.targetId) };
}

// Mapa nazwa logiczna -> UUID agenta oraz klasa ryzyka.
export interface AgentDirectory {
  resolve(ref: string): Promise<string | null>;
  riskClass(agentId: string): Promise<RiskClass>;
}

export class InMemoryAgentDirectory implements AgentDirectory {
  constructor(private readonly byName: Map<string, { id: string; risk: RiskClass }>) {}
  async resolve(ref: string): Promise<string | null> {
    const n = normalizeAgentRef(ref);
    if (isUuid(n)) return n;
    return this.byName.get(n)?.id ?? null;
  }
  async riskClass(agentId: string): Promise<RiskClass> {
    for (const v of this.byName.values()) if (v.id === normalizeAgentRef(agentId)) return v.risk;
    return 'medium';
  }
}

export class PgAgentDirectory implements AgentDirectory {
  constructor(private readonly db: Queryable) {}
  async resolve(ref: string): Promise<string | null> {
    const n = normalizeAgentRef(ref);
    if (isUuid(n)) return n;
    const res = await this.db.query(
      `SELECT DISTINCT a.id FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id
       WHERE lower(btrim(m.name)) = $1`,
      [n],
    );
    if (res.rows.length === 0) return null;
    if (res.rows.length > 1) throw new Error('niejednoznaczna nazwa agenta');
    return String(res.rows[0]?.['id']);
  }
  async riskClass(agentId: string): Promise<RiskClass> {
    const res = await this.db.query('SELECT risk_class FROM agents WHERE id = $1::uuid', [agentId]);
    const v = res.rows[0]?.['risk_class'];
    return v === 'low' || v === 'critical' ? v : 'medium';
  }
}

// Cztery oczy dla agenta krytycznego: pierwszy admin składa wniosek (request), drugi, INNY admin, potwierdza go
// kodem (verify). Wniosek jest jednorazowy i ważny 1 h.
export class CosignRequired extends Error {
  constructor(readonly code: string) {
    super('engage agenta krytycznego wymaga potwierdzenia drugiego admina');
    this.name = 'CosignRequired';
  }
}

export interface ApprovalVerifier {
  request(agentId: string, byId: string): Promise<string>;
  /** Zużywa wniosek, jeśli kod istnieje, dotyczy tego agenta, jest świeży i złożył go kto inny niż byId. */
  verify(code: string, agentId: string, byId: string): Promise<boolean>;
}

export class PgApprovalVerifier implements ApprovalVerifier {
  constructor(private readonly db: Queryable) {}
  async request(agentId: string, byId: string): Promise<string> {
    const res = await this.db.query(
      `INSERT INTO kill_switch_cosign (agent_id, requested_by) VALUES ($1::uuid, $2) RETURNING id`,
      [agentId, byId],
    );
    return String((res.rows[0] as { id: string }).id);
  }
  async verify(code: string, agentId: string, byId: string): Promise<boolean> {
    if (!isUuid(code)) return false;
    const res = await this.db.query(
      `UPDATE kill_switch_cosign SET consumed_by = $3, consumed_at = now()
       WHERE id = $1::uuid AND agent_id = $2::uuid AND consumed_at IS NULL
         AND requested_by <> $3 AND created_at > now() - interval '1 hour'
       RETURNING id`,
      [code, agentId, byId],
    );
    return res.rows.length > 0;
  }
}

export class InMemoryApprovalVerifier implements ApprovalVerifier {
  private seq = 0;
  private readonly reqs = new Map<string, { agentId: string; by: string; used: boolean }>();
  async request(agentId: string, byId: string): Promise<string> {
    const code = `kod-${++this.seq}`;
    this.reqs.set(code, { agentId, by: byId, used: false });
    return code;
  }
  async verify(code: string, agentId: string, byId: string): Promise<boolean> {
    const r = this.reqs.get(code);
    if (!r || r.used || r.agentId !== agentId || r.by === byId) return false;
    r.used = true;
    return true;
  }
}

function validate(t: KillTarget): void {
  if (t.scope === 'global' && t.targetId !== undefined) throw new Error('scope global nie przyjmuje target_id');
  if (t.scope !== 'global' && !t.targetId) throw new Error(`scope ${t.scope} wymaga target_id`);
}

export class InMemoryKillSwitchStore implements KillSwitchStore {
  private active: KillSwitchRecord[] = [];
  private same(r: KillSwitchRecord, t: KillTarget): boolean {
    return r.scope === t.scope && r.targetId === (t.targetId ?? null);
  }
  async engage(t0: KillTarget, by: string, reason: string): Promise<void> {
    const t = normTarget(t0);
    if (this.active.some((r) => this.same(r, t))) return;
    this.active.push({ scope: t.scope, targetId: t.targetId ?? null, engagedBy: by, reason });
  }
  async disengage(t0: KillTarget): Promise<boolean> {
    const t = normTarget(t0);
    const before = this.active.length;
    this.active = this.active.filter((r) => !this.same(r, t));
    return this.active.length < before;
  }
  async listActive(): Promise<KillSwitchRecord[]> {
    return [...this.active];
  }
}

export class PgKillSwitchStore implements KillSwitchStore {
  constructor(private readonly db: Queryable) {}

  async engage(t0: KillTarget, by: string, reason: string): Promise<void> {
    const t = normTarget(t0);
    await this.db.query(
      `INSERT INTO kill_switches (scope, target_id, engaged_by, reason) VALUES ($1, $2, $3, $4)
       ON CONFLICT (scope, COALESCE(target_id, '')) WHERE released_at IS NULL DO NOTHING`,
      [t.scope, t.targetId ?? null, by, reason],
    );
  }

  async disengage(t0: KillTarget, by: string): Promise<boolean> {
    const t = normTarget(t0);
    const res = await this.db.query(
      `UPDATE kill_switches SET released_at = now(), released_by = $3
       WHERE released_at IS NULL AND scope = $1 AND target_id IS NOT DISTINCT FROM $2
       RETURNING id`,
      [t.scope, t.targetId ?? null, by],
    );
    return res.rows.length > 0;
  }

  async listActive(): Promise<KillSwitchRecord[]> {
    const res = await this.db.query(
      'SELECT scope, target_id, engaged_by, reason FROM kill_switches WHERE released_at IS NULL',
    );
    return res.rows.map((r) => ({
      scope: r['scope'] as KillScope,
      targetId: (r['target_id'] as string | null) ?? null,
      engagedBy: String(r['engaged_by']),
      reason: String(r['reason']),
    }));
  }
}

export interface HaltCheck {
  agentId?: string;
  connectorId?: string;
}

export interface KillSwitchServiceOpts {
  directory?: AgentDirectory;
  approvals?: ApprovalVerifier;
}

export class KillSwitchService {
  constructor(
    private readonly store: KillSwitchStore,
    private readonly audit: AuditSink,
    private readonly opts: KillSwitchServiceOpts = {},
  ) {}

  // Zamienia nazwę logiczną agenta na UUID (gdy jest katalog); bez katalogu tylko normalizacja.
  private async resolveTarget(t: KillTarget): Promise<{ target: KillTarget; original?: string }> {
    validate(t);
    const norm = normTarget(t);
    if (t.scope !== 'agent' || !this.opts.directory || !norm.targetId) return { target: norm };
    const id = await this.opts.directory.resolve(norm.targetId);
    if (!id) throw new Error('nieznany agent');
    return { target: { scope: 'agent', targetId: id }, original: id === norm.targetId ? undefined : norm.targetId };
  }

  async engage(t: KillTarget, by: Actor, reason: string, approvalCode?: string): Promise<void> {
    const { target, original } = await this.resolveTarget(t);
    let risk: RiskClass | undefined;
    if (target.scope === 'agent' && this.opts.directory && target.targetId) {
      risk = await this.opts.directory.riskClass(target.targetId);
      if (risk === 'critical') {
        const ap = this.opts.approvals;
        if (!ap) throw new Error('engage agenta krytycznego: niepoprawny lub zużyty kod potwierdzenia');
        if (!approvalCode) throw new CosignRequired(await ap.request(target.targetId, by.id));
        if (!(await ap.verify(approvalCode, target.targetId, by.id))) throw new Error('engage agenta krytycznego: niepoprawny lub zużyty kod potwierdzenia');
      }
    }
    const storedReason = original ? `${reason} [agent: ${original}]` : reason;
    await this.store.engage(target, by.id, storedReason); // reason (wolny tekst) trafia tylko do store, nie do audytu
    await this.audit.append({
      actor: by,
      action: 'safety.kill_switch.engaged',
      meta: {
        scope: target.scope,
        target_id: target.targetId ?? null,
        result: 'engaged',
        ...(risk ? { risk_class: risk } : {}),
      },
      // Powód to wolny tekst (może zawierać PII): tylko jako HMAC w payload_hash.
      payload: { reason },
    });
  }

  async disengage(t: KillTarget, by: Actor, reason: string): Promise<void> {
    void reason; // wolny tekst nie trafia do audytu (allowlista meta)
    const { target } = await this.resolveTarget(t);
    const changed = await this.store.disengage(target, by.id);
    await this.audit.append({
      actor: by,
      action: 'safety.kill_switch.disengaged',
      meta: { scope: target.scope, target_id: target.targetId ?? null, result: changed ? 'released' : 'noop' },
      payload: { reason },
    });
  }

  // Zwraca aktywny kill-switch obejmujący cel albo null.
  async isHalted(check: HaltCheck): Promise<KillSwitchRecord | null> {
    const active = await this.store.listActive();
    const agent = check.agentId === undefined ? undefined : normalizeAgentRef(check.agentId);
    const connector = check.connectorId === undefined ? undefined : normalizeAgentRef(check.connectorId);
    const same = (a: string | null, b: string | undefined): boolean =>
      a !== null && b !== undefined && normalizeAgentRef(a) === b;
    return (
      active.find(
        (r) =>
          r.scope === 'global' ||
          (r.scope === 'agent' && same(r.targetId, agent)) ||
          (r.scope === 'connector' && same(r.targetId, connector)),
      ) ?? null
    );
  }

  // Aktywne switche dla panelu stanu (M1-T10): bez reason (wolny tekst, ryzyko PII).
  async active(): Promise<Array<{ scope: KillScope; targetId: string | null }>> {
    const rows = await this.store.listActive();
    return rows.map((r) => ({ scope: r.scope, targetId: r.targetId }));
  }
}

export type GateResult = { ok: true } | { ok: false; error: ActionableError };

// Pierwszy punkt kontrolny policy-engine (T15): kill-switch ma pierwszeństwo przed regułami.
export async function killSwitchGate(
  svc: KillSwitchService,
  check: HaltCheck,
  correlationId: string = randomUUID(),
): Promise<GateResult> {
  const halted = await svc.isHalted(check);
  if (!halted) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'FORBIDDEN',
      message: `Kill-switch aktywny (scope ${halted.scope}): intencja odrzucona.`,
      correlation_id: correlationId,
    }),
  };
}
