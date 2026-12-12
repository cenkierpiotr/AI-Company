import {
  APPROVAL_PRESETS,
  ACTION_CATEGORIES,
  ApprovalLimitInputSchema,
  ApprovalPolicyInputSchema,
  isPresetId,
  type ActionCategory,
  type ApprovalMode,
  type ApprovalPolicy,
  type ApprovalPolicyInput,
  type AuditSink,
  type PresetId,
} from '@acos/contracts';
import { isConsentRequired } from './hard-floors.js';
import { VersionConflictError, type ApprovalPolicyStore, type ChangeKind } from './approval-policy-store.js';

// JEDYNE miejsce zapisu polityk akceptacji (ADR-0025). Agent nie ma tej sciezki; test statyczny pilnuje, ze
// approval_policies zapisuje wylacznie ten modul i store.

export interface PolicyActor {
  id: string;
  role: 'admin';
}

export type AdminResult<T> = { ok: true; value: T } | { ok: false; code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND'; message: string };

const AUDIT_ACTOR = (a: PolicyActor) => ({ kind: 'human' as const, id: a.id });
const reasonOk = (r: unknown): r is string => typeof r === 'string' && r.trim().length >= 3 && r.length <= 500;

export const CONSENT_TEXT_VERSION = 'v1';
export const CONSENT_TEXT_PL =
  'Rozumiem, że w tej kategorii agent wykona akcję bez mojej akceptacji, a skutki prawne i finansowe są nieodwracalne. Potwierdzam świadomie.';

export class ApprovalPolicyAdmin {
  constructor(
    private readonly store: ApprovalPolicyStore,
    private readonly audit: AuditSink,
  ) {}

  async overview(): Promise<{
    policies: ApprovalPolicy[];
    default_mode: ApprovalMode;
    enforcement: boolean;
    consents: Record<string, boolean>;
    limits: Awaited<ReturnType<ApprovalPolicyStore['listLimits']>>;
  }> {
    const consents: Record<string, boolean> = {};
    for (const c of ACTION_CATEGORIES) if (isConsentRequired(c)) consents[c] = (await this.store.activeConsent(c)) !== null;
    return {
      policies: await this.store.listPolicies(),
      default_mode: await this.store.defaultMode(),
      enforcement: await this.store.enforcementEnabled(),
      consents,
      limits: await this.store.listLimits(),
    };
  }

  // Walidacja wspolna dla zapisu i symulacji: twarda podloga i zgoda dla kategorii wysokiego ryzyka.
  private async check(p: ApprovalPolicyInput): Promise<string | null> {
    if (p.category === 'data_deletion' && p.mode !== 'require_approval') {
      return 'Usuwanie danych zawsze wymaga akceptacji (twarda podłoga, nie do zmiany).';
    }
    if (p.mode !== 'require_approval' && p.enabled && p.category !== null && isConsentRequired(p.category) && !(await this.store.activeConsent(p.category))) {
      return 'Tryb automatyczny w tej kategorii wymaga osobnego, jawnego potwierdzenia właściciela.';
    }
    return null;
  }

  async setPolicy(actor: PolicyActor, raw: unknown, reason: unknown, expectedVersion?: number, kind: ChangeKind = 'update'): Promise<AdminResult<ApprovalPolicy>> {
    if (!reasonOk(reason)) return { ok: false, code: 'VALIDATION_FAILED', message: 'Powód zmiany jest wymagany (3-500 znaków).' };
    const parsed = ApprovalPolicyInputSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'VALIDATION_FAILED', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    const bad = await this.check(parsed.data);
    if (bad) return { ok: false, code: 'FORBIDDEN', message: bad };
    try {
      const row = await this.store.savePolicy(parsed.data, actor.id, reason.trim(), kind, expectedVersion);
      await this.audit.append({
        actor: AUDIT_ACTOR(actor),
        action: 'approval_policy.changed',
        meta: {
          policy_id: row.id, rule_version: String(row.version), mode: row.mode, scope: row.scope,
          ...(row.category ? { category: row.category } : {}),
          ...(row.agent_id ? { agent_id: row.agent_id } : {}),
        },
      });
      return { ok: true, value: row };
    } catch (e) {
      if (e instanceof VersionConflictError) return { ok: false, code: 'CONFLICT', message: e.message };
      throw e;
    }
  }

  async applyPreset(actor: PolicyActor, presetId: string, reason: unknown): Promise<AdminResult<{ applied: number }>> {
    if (!reasonOk(reason)) return { ok: false, code: 'VALIDATION_FAILED', message: 'Powód zmiany jest wymagany (3-500 znaków).' };
    if (!isPresetId(presetId)) return { ok: false, code: 'VALIDATION_FAILED', message: 'Nieznany preset.' };
    const preset = APPROVAL_PRESETS[presetId as PresetId];
    let applied = 0;
    for (const category of ACTION_CATEGORIES) {
      let mode = preset.modes[category];
      // Kategoria z wymagana zgoda bez zgody zostaje przy akceptacji (preset nie omija potwierdzenia).
      if (mode !== 'require_approval' && isConsentRequired(category) && !(await this.store.activeConsent(category))) mode = 'require_approval';
      const input = ApprovalPolicyInputSchema.parse({ scope: 'category', category, mode });
      await this.store.savePolicy(input, actor.id, `preset:${presetId}: ${String(reason).trim()}`, 'preset');
      applied += 1;
    }
    // Wiersz instancji = domyslny tryb dla typow bez kategorii (fail closed).
    await this.store.savePolicy(ApprovalPolicyInputSchema.parse({ scope: 'instance', mode: 'require_approval' }), actor.id, `preset:${presetId}`, 'preset');
    await this.audit.append({
      actor: AUDIT_ACTOR(actor),
      action: 'approval_policy.preset_applied',
      meta: { rule: presetId, count: applied },
    });
    return { ok: true, value: { applied } };
  }

  async grantConsent(actor: PolicyActor, category: string, confirm: unknown, textVersion: unknown, secondAdmin: string | null, reason: unknown): Promise<AdminResult<{ granted: true }>> {
    if (!(ACTION_CATEGORIES as readonly string[]).includes(category) || !isConsentRequired(category as ActionCategory)) {
      return { ok: false, code: 'VALIDATION_FAILED', message: 'Ta kategoria nie wymaga osobnego potwierdzenia.' };
    }
    if (confirm !== true || textVersion !== CONSENT_TEXT_VERSION) return { ok: false, code: 'VALIDATION_FAILED', message: 'Wymagane jawne potwierdzenie aktualnej treści.' };
    if (!reasonOk(reason)) return { ok: false, code: 'VALIDATION_FAILED', message: 'Powód jest wymagany (3-500 znaków).' };
    await this.store.grantConsent({ category: category as ActionCategory, textVersion: CONSENT_TEXT_VERSION, grantedBy: actor.id, secondAdmin, reason: String(reason).trim() });
    await this.audit.append({ actor: AUDIT_ACTOR(actor), action: 'approval_policy.consent_recorded', meta: { category, rule_version: CONSENT_TEXT_VERSION } });
    return { ok: true, value: { granted: true } };
  }

  async revokeConsent(actor: PolicyActor, category: string): Promise<AdminResult<{ revoked: boolean }>> {
    if (!(ACTION_CATEGORIES as readonly string[]).includes(category)) return { ok: false, code: 'VALIDATION_FAILED', message: 'Nieznana kategoria.' };
    const revoked = await this.store.revokeConsent(category as ActionCategory, actor.id);
    // Cofniecie zgody natychmiast wraca kategorie do akceptacji.
    if (revoked) {
      const input = ApprovalPolicyInputSchema.parse({ scope: 'category', category, mode: 'require_approval' });
      await this.store.savePolicy(input, actor.id, 'cofnięcie potwierdzenia', 'update');
    }
    await this.audit.append({ actor: AUDIT_ACTOR(actor), action: 'approval_policy.changed', meta: { category, decision: 'consent_revoked', mode: 'require_approval' } });
    return { ok: true, value: { revoked } };
  }

  async saveLimit(actor: PolicyActor, raw: unknown): Promise<AdminResult<unknown>> {
    const parsed = ApprovalLimitInputSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'VALIDATION_FAILED', message: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ') };
    const row = await this.store.saveLimit(parsed.data, actor.id);
    await this.audit.append({ actor: AUDIT_ACTOR(actor), action: 'approval_policy.changed', meta: { decision: 'limit', ...(row.category ? { category: row.category } : {}) } });
    return { ok: true, value: row };
  }

  async history(policyId: string) {
    return this.store.history(policyId);
  }

  // Przywrocenie wersji z historii = nowa wersja (nic nie jest kasowane).
  async restore(actor: PolicyActor, policyId: string, version: number, reason: unknown): Promise<AdminResult<ApprovalPolicy>> {
    const h = (await this.store.history(policyId)).find((x) => x.version === version);
    if (!h) return { ok: false, code: 'NOT_FOUND', message: 'Brak takiej wersji.' };
    const r = await this.setPolicy(actor, h.snapshot, reason, undefined, 'restore');
    if (r.ok) await this.audit.append({ actor: AUDIT_ACTOR(actor), action: 'approval_policy.restored', meta: { policy_id: policyId, rule_version: String(version) } });
    return r;
  }

  // Symulacja "co by sie stalo": efektywny tryb dla kategorii/agenta wg obecnych polityk, bez zapisu.
  async simulate(input: { category: string; agent_id?: string; amount_minor?: number }) {
    const { resolveApprovalMode } = await import('./approval-policy.js');
    const { categoryOfIntent } = await import('@acos/contracts');
    const category = (ACTION_CATEGORIES as readonly string[]).includes(input.category) ? (input.category as ActionCategory) : categoryOfIntent(input.category);
    const consent = isConsentRequired(category) ? await this.store.activeConsent(category as ActionCategory) : null;
    return resolveApprovalMode({
      facts: { agentId: input.agent_id ?? '00000000-0000-4000-8000-000000000000', category, amountMinor: input.amount_minor !== undefined ? BigInt(input.amount_minor) : null },
      policies: (await this.store.listPolicies()).filter((p) => p.enabled),
      fallback: await this.store.defaultMode(),
      floors: { killSwitchEngaged: false, untrustedExecParam: false, consentRecorded: consent !== null, recipientBlocked: false, limitExceeded: false, incidentDegraded: false },
    });
  }
}
