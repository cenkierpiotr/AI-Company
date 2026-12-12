import {
  checkPublishAllowed,
  createError,
  intentToCmdSubject,
  isKnownIntent,
  resolveEffectiveAutonomy,
  type ActionableError,
  type AuditSink,
  type Clock,
  type Envelope,
  type TaintLevel,
  type ErrorCode,
  type GoldenRule,
  type GoldenRulesApproval,
  SystemClock,
} from '@acos/contracts';
import { checkCausationDepth, effectiveMaxDepth } from '../internal-comm/depth.js';
import { killSwitchGate, type KillSwitchService } from '../safety/kill-switch.js';
import type { Queryable } from '../safety/counter-store.js';
import type { AiLabelSettings } from '../outbound/labeling.js';
import type { BrandContextProvider } from '../brand/provider.js';
import { applyAiLabeling, applyBrandTemplates } from '../outbound/labeling.js';
import { checkUntrustedExecParams } from './rules/quarantine.js';
import { applyL1 } from './rules/l1.js';
import { evaluateGoldenRules } from './rules/golden.js';
import type { ApprovalResolver, ApprovalResolution } from './approval-service.js';

// Stały UUID aktora systemowego w audycie (PgAuditSink wymaga UUID).
export const POLICY_ENGINE_ACTOR_ID = '00000000-0000-4000-8000-0000000000a1';
export const POLICY_ENGINE_DECIDED_BY = 'system:policy-engine';

// Jedyny kształt komendy produkowanej w M0: szkic. Trybu execute nie ma w typie.
export interface CommandDraft {
  mode: 'draft';
  subject: string;
  intentId: string;
  agentId: string;
  correlationId: string;
  payload: unknown;
}

export type PolicyDecision =
  | {
      status: 'drafted';
      intentId: string;
      autonomy: number;
      rule: string;
      draft: CommandDraft;
      requiresContentPreview: boolean;
    }
  | {
      // Polityka akceptacji (ADR-0025): tryb auto / auto_notify, bez udziału człowieka. Wykonanie to osobny krok (dispatcher).
      status: 'auto_approved';
      intentId: string;
      autonomy: number;
      rule: string;
      mode: 'auto' | 'auto_notify';
      policyId: string | null;
      policyVersion: number | null;
      draft: CommandDraft;
    }
  | { status: 'rejected'; intentId: string; rule: string; error: ActionableError };

export type IntentStatus = 'proposed' | 'drafted' | 'rejected' | 'auto_approved';
export interface IntentRecord {
  id: string;
  type: string;
  envelope: Envelope;
  status: IntentStatus;
  requiresContentPreview: boolean;
  decidedBy: string | null;
  decidedAtMs: number | null;
}

export interface IntentStore {
  // false gdy intencja o tym id już istnieje (idempotencja).
  insertProposed(id: string, env: Envelope): Promise<boolean>;
  decide(id: string, status: 'drafted' | 'rejected' | 'auto_approved', requiresContentPreview: boolean): Promise<void>;
}

export interface InboxItem {
  intentId: string;
  agentId: string;
  type: string;
  requiresContentPreview: boolean;
  // Opcjonalne: treść szkicu i poziom skażenia (T08, WYSIWYA). Brak = fail closed (untrusted, pusty payload).
  payload?: Record<string, unknown>;
  taint?: TaintLevel;
  // T09: pozycja kontrolna z celowym błędem; jej decyzja nigdy nie wychodzi na zewnątrz.
  control?: boolean;
}
// Pozycja inboxu dla człowieka. Tabelę approvals i API inboxu dostarcza T16.
export interface InboxSink {
  enqueue(item: InboxItem): Promise<void>;
}

export interface AutonomyConfig {
  instanceDefault(): Promise<number>;
  // null gdy agent nie istnieje.
  agentMax(agentId: string): Promise<number | null>;
}

export class InMemoryIntentStore implements IntentStore {
  constructor(private readonly clock: Clock = { now: () => new Date(0), nowMs: () => 0 }) {}
  readonly records = new Map<string, IntentRecord>();
  async insertProposed(id: string, env: Envelope): Promise<boolean> {
    if (this.records.has(id)) return false;
    this.records.set(id, {
      id, type: env.type, envelope: env, status: 'proposed',
      requiresContentPreview: false, decidedBy: null, decidedAtMs: null,
    });
    return true;
  }
  async decide(id: string, status: 'drafted' | 'rejected' | 'auto_approved', requiresContentPreview: boolean): Promise<void> {
    const r = this.records.get(id);
    if (!r) throw new Error(`Brak intencji ${id}`);
    r.status = status;
    r.requiresContentPreview = requiresContentPreview;
    r.decidedBy = POLICY_ENGINE_DECIDED_BY;
    r.decidedAtMs = this.clock.nowMs();
  }
}

export class FakeInboxSink implements InboxSink {
  readonly items: InboxItem[] = [];
  async enqueue(item: InboxItem): Promise<void> {
    this.items.push(item);
  }
}

export class InMemoryAutonomyConfig implements AutonomyConfig {
  constructor(
    private readonly instance: number,
    private readonly agents: Map<string, number>,
  ) {}
  async instanceDefault(): Promise<number> {
    return this.instance;
  }
  async agentMax(agentId: string): Promise<number | null> {
    return this.agents.get(agentId) ?? null;
  }
}

const bareUuid = (urn: string): string => urn.replace(/^urn:uuid:/, '');

export class PgIntentStore implements IntentStore {
  constructor(private readonly db: Queryable) {}
  async insertProposed(id: string, env: Envelope): Promise<boolean> {
    const res = await this.db.query(
      `INSERT INTO intents (id, type, envelope, status) VALUES ($1, $2, $3::jsonb, 'proposed')
       ON CONFLICT (id) DO NOTHING RETURNING id`,
      [id, env.type, JSON.stringify(env)],
    );
    return res.rows.length > 0;
  }
  async decide(id: string, status: 'drafted' | 'rejected' | 'auto_approved', requiresContentPreview: boolean): Promise<void> {
    await this.db.query(
      `UPDATE intents SET status = $2, requires_content_preview = $3, decided_by = $4, decided_at = now()
       WHERE id = $1 AND status = 'proposed'`,
      [id, status, requiresContentPreview, POLICY_ENGINE_DECIDED_BY],
    );
  }
}

export class PgAutonomyConfig implements AutonomyConfig {
  constructor(private readonly db: Queryable) {}
  async instanceDefault(): Promise<number> {
    const res = await this.db.query(`SELECT value FROM instance_settings WHERE key = 'default_autonomy'`);
    const row = res.rows[0];
    return row ? Number(row['value']) : 1;
  }
  async agentMax(agentId: string): Promise<number | null> {
    const res = await this.db.query(
      `SELECT m.max_autonomy FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id WHERE a.id = $1`,
      [agentId],
    );
    const row = res.rows[0];
    return row ? Number(row['max_autonomy']) : null;
  }
}

export interface PolicyEngineDeps {
  killSwitch: KillSwitchService;
  audit: AuditSink;
  inbox: InboxSink;
  intents: IntentStore;
  autonomy: AutonomyConfig;
  // Etykiety AI w treści wychodzącej (art. 50): stopka i metadane zawsze, sufiks nadawcy wg ustawienia.
  aiLabel: AiLabelSettings;
  // M2-T11: papeteria/sygnatura z Brand Kitu (opcjonalne; brak = tylko stopka tekstowa).
  brand?: BrandContextProvider;
  // M2-T05: limit z instance_settings.max_causation_depth (brak = twardy sufit z koperty).
  maxCausationDepth?: () => Promise<number | null>;
  // OIC-T12: zatwierdzone złote reguły działów (brak = zachowanie bez zmian).
  goldenRules?: () => readonly GoldenRule[];
  // D-04: rekordy zatwierdzenia ai:* (brak = reguły z approvedBy ai:* nie są egzekwowane).
  goldenApprovals?: () => readonly GoldenRulesApproval[];
  // Zegar do kontroli terminu przeglądu reguł (brak = zegar systemowy).
  clock?: Clock;
  // ADR-0025: polityki akceptacji. Brak = zachowanie sprzed polityk (zawsze szkic do akceptacji człowieka).
  approvals?: ApprovalResolver;
  // Wywoływane po dopuszczeniu akcji w trybie auto / auto_notify (wykonanie przez dispatcher, powiadomienie właściciela).
  onAutoApproved?: (d: Extract<PolicyDecision, { status: 'auto_approved' }>, r: ApprovalResolution) => Promise<void>;
}

export class PolicyEngine {
  constructor(private readonly deps: PolicyEngineDeps) {}

  // Kolejność: duplikat, kill-switch (pierwszeństwo przed regułami), aktor, ACL tematu,
  // znany typ, autonomia, reguły L1, audyt, inbox, zapis decyzji.
  async decide(env: Envelope): Promise<PolicyDecision> {
    const intentId = bareUuid(env.id);
    const correlationId = bareUuid(env.correlation_id);
    const agentId = env.actor.id;

    if (!(await this.deps.intents.insertProposed(intentId, env))) {
      const error = createError({
        code: 'CONFLICT',
        message: 'Intencja o tym identyfikatorze została już rozpatrzona.',
        correlation_id: correlationId,
      });
      return { status: 'rejected', intentId, rule: 'duplicate', error };
    }

    try {
      return await this.evaluate(env, intentId, correlationId, agentId);
    } catch (e) {
      // Awaria po insertProposed nie może zostawić intencji w "proposed" (nie byłoby ponowienia ani śladu).
      await this.deps.intents.decide(intentId, 'rejected', false).catch(() => undefined);
      throw e;
    }
  }

  private async evaluate(env: Envelope, intentId: string, correlationId: string, agentId: string): Promise<PolicyDecision> {
    const reject = async (code: ErrorCode, rule: string, message: string): Promise<PolicyDecision> => {
      const error = createError({ code, message, correlation_id: correlationId });
      return this.reject(env, intentId, rule, error);
    };

    const gate = await killSwitchGate(
      this.deps.killSwitch,
      { agentId, connectorId: env.type.split('.')[1] },
      correlationId,
    );
    if (!gate.ok) return this.reject(env, intentId, 'kill_switch', gate.error);

    if (env.actor.kind !== 'agent') {
      return reject('FORBIDDEN', 'actor_not_agent', 'Intencje zgłaszają wyłącznie agenci.');
    }
    const acl = checkPublishAllowed('agent', env.type);
    if (!acl.ok) return reject('FORBIDDEN', 'subject_acl', acl.reason);
    if (!isKnownIntent(env.type)) {
      return reject('VALIDATION_FAILED', 'unknown_type', 'Nieznany typ intencji.');
    }

    const depthLimit = effectiveMaxDepth(this.deps.maxCausationDepth ? await this.deps.maxCausationDepth() : null);
    const depthCheck = checkCausationDepth(env.causation_depth, depthLimit, correlationId);
    if (!depthCheck.ok) return this.reject(env, intentId, 'depth_exceeded', depthCheck.error);

    let autonomy: number;
    try {
      const max = await this.deps.autonomy.agentMax(agentId);
      if (max === null) return reject('FORBIDDEN', 'unknown_agent', 'Nieznany agent.');
      autonomy = resolveEffectiveAutonomy(max, await this.deps.autonomy.instanceDefault());
    } catch (e) {
      return reject('INTERNAL', 'autonomy_config', e instanceof Error ? e.message : 'Błędna konfiguracja autonomii.');
    }

    const q = checkUntrustedExecParams({ type: env.type, payload: env.payload });
    if (!q.ok) {
      return reject(
        'APPROVAL_REQUIRED',
        'quarantine.untrusted_exec_param',
        `Parametr wykonawczy pochodzi z niezaufanej treści (${q.fields.join(', ')}); wymagane zatwierdzenie człowieka.`,
      );
    }

    if (this.deps.goldenRules) {
      const today = (this.deps.clock ?? new SystemClock()).now().toISOString().slice(0, 10);
      const g = evaluateGoldenRules(this.deps.goldenRules(), { type: env.type, autonomy, today }, this.deps.goldenApprovals?.() ?? []);
      // Reguła po terminie przeglądu: blokada (fail closed); decyzja wskazuje id i wersję reguły.
      if (g.overdue) {
        const h = g.overdue;
        return reject(
          'FORBIDDEN',
          `golden.review_overdue.${h.ruleId}@v${h.version}`,
          `Złota reguła ${h.ruleId} (wersja ${h.version}) jest po terminie przeglądu; decyzja zablokowana do ponownego zatwierdzenia przez właściciela (${h.owner}).`,
        );
      }
      // Przekroczony pułap autonomii: eskalacja do człowieka.
      if (g.exceeded) {
        const h = g.exceeded;
        return reject(
          'APPROVAL_REQUIRED',
          `golden.${h.ruleId}@v${h.version}`,
          `Złota reguła ${h.ruleId} (wersja ${h.version}) ogranicza autonomię do poziomu ${h.maxAutonomy}; wymagane zatwierdzenie człowieka.`,
        );
      }
    }

    // Polityki akceptacji: tryb liczony po wszystkich regułach odrzucenia, przed domyślnym szkicem.
    const approval = this.deps.approvals
      ? await this.deps.approvals.resolve(env, agentId, { untrustedExecParam: false, killSwitchEngaged: false })
      : null;

    const result = applyL1({ type: env.type, taint: env.taint.level });
    // Jedyny render treści wychodzącej: etykiety AI (art. 50) naklejane w policy-engine,
    // nigdy w kodzie agenta. Stopka i X-AI-Generated zawsze, sufiks nadawcy wg ustawienia.
    const labeled = await applyBrandTemplates(
      applyAiLabeling(env.payload, { senderLabel: await this.deps.aiLabel.senderLabelEnabled() }),
      this.deps.brand,
    );
    const draft: CommandDraft = {
      mode: result.mode,
      subject: intentToCmdSubject(env.type),
      intentId,
      agentId,
      correlationId,
      payload: labeled,
    };

    if (approval && approval.mode !== 'require_approval') {
      const mode = approval.mode;
      const rule = approval.ruleId ? `approval_policy.${mode}` : `approval_default.${mode}`;
      await this.audit(env, intentId, 'auto_approved', rule, undefined, {
        mode, category: approval.category,
        ...(approval.ruleId ? { policy_id: approval.ruleId } : {}),
        ...(approval.policyVersion !== null ? { rule_version: String(approval.policyVersion) } : {}),
      });
      await this.deps.approvals?.recordAuto(env, intentId, mode, approval, 0);
      await this.deps.intents.decide(intentId, 'auto_approved', false);
      const d: Extract<PolicyDecision, { status: 'auto_approved' }> = {
        status: 'auto_approved', intentId, autonomy, rule, mode,
        policyId: approval.ruleId, policyVersion: approval.policyVersion, draft,
      };
      if (this.deps.onAutoApproved) await this.deps.onAutoApproved(d, approval);
      return d;
    }

    const draftRule = approval && approval.floors.length > 0 ? `${result.rule}+floor.${approval.floors[0]?.id}` : result.rule;
    await this.audit(env, intentId, 'drafted', draftRule);
    await this.deps.inbox.enqueue({
      intentId, agentId, type: env.type, requiresContentPreview: result.requiresContentPreview,
      taint: env.taint.level, payload: env.payload,
    });
    await this.deps.intents.decide(intentId, 'drafted', result.requiresContentPreview);
    return {
      status: 'drafted', intentId, autonomy, rule: draftRule, draft,
      requiresContentPreview: result.requiresContentPreview,
    };
  }
  private async reject(env: Envelope, intentId: string, rule: string, error: ActionableError): Promise<PolicyDecision> {
    await this.audit(env, intentId, 'rejected', rule, error.code);
    await this.deps.intents.decide(intentId, 'rejected', false);
    return { status: 'rejected', intentId, rule, error };
  }

  // Meta wyłącznie z allowlisty (identyfikatory i kody), bez treści intencji.
  private async audit(env: Envelope, intentId: string, decision: string, rule: string, reasonCode?: string, extra?: Record<string, string>): Promise<void> {
    const meta: Record<string, string> = { intent_id: intentId, decision, rule, ...(extra ?? {}) };
    if (env.actor.kind === 'agent') meta['agent_id'] = env.actor.id;
    if (reasonCode) meta['reason_code'] = reasonCode;
    await this.deps.audit.append({
      actor: { kind: 'system', id: POLICY_ENGINE_ACTOR_ID },
      action: `policy.intent.${decision}`,
      meta,
    });
  }
}

