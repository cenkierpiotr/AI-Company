import { SystemClock, categoryOfIntent, type ApprovalMode, type Envelope, type ResolvedCategory } from '@acos/contracts';
import { resolveApprovalMode, type ResolvedApproval } from './approval-policy.js';
import type { ApprovalLimit, ApprovalPolicyStore } from './approval-policy-store.js';
import { isConsentRequired } from './hard-floors.js';

// Zbiera fakty o akcji i rozstrzyga tryb akceptacji (ADR-0025). Sam nic nie zapisuje poza odczytem.

export interface ApprovalResolution extends ResolvedApproval {
  category: ResolvedCategory;
  amountMinor: bigint | null;
  recipients: number;
}

export interface ApprovalResolver {
  resolve(env: Envelope, agentId: string, ctx: { untrustedExecParam: boolean; killSwitchEngaged: boolean }): Promise<ApprovalResolution>;
  recordAuto(
    env: Envelope,
    intentId: string,
    mode: 'auto' | 'auto_notify',
    r: ApprovalResolution,
    undoWindowSec: number,
  ): Promise<void>;
}

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function amountOf(payload: unknown): bigint | null {
  if (payload === null || typeof payload !== 'object') return null;
  const v = (payload as Record<string, unknown>)['amount_minor'];
  if (typeof v === 'number' && Number.isSafeInteger(v) && v >= 0) return BigInt(v);
  if (typeof v === 'string' && /^\d{1,18}$/.test(v)) return BigInt(v);
  return null;
}

function recipientsOf(payload: unknown): number {
  if (payload === null || typeof payload !== 'object') return 1;
  const r = (payload as Record<string, unknown>)['recipients'];
  return Array.isArray(r) ? r.length : 1;
}

function limitFor(limits: readonly ApprovalLimit[], agentId: string, category: string): ApprovalLimit[] {
  return limits.filter((l) => (l.agent_id === null || l.agent_id === agentId) && (l.category === null || l.category === category));
}

export class StoreApprovalResolver implements ApprovalResolver {
  constructor(
    private readonly store: ApprovalPolicyStore,
    private readonly nowMs: () => number = () => new SystemClock().nowMs(),
  ) {}

  async resolve(env: Envelope, agentId: string, ctx: { untrustedExecParam: boolean; killSwitchEngaged: boolean }): Promise<ApprovalResolution> {
    const category = categoryOfIntent(env.type);
    const amountMinor = amountOf(env.payload);
    const recipients = recipientsOf(env.payload);
    // Wyłącznik awaryjny funkcji: wracamy do zachowania sprzed polityk (wszystko wymaga akceptacji).
    const enabled = await this.store.enforcementEnabled();
    const fallback: ApprovalMode = enabled ? await this.store.defaultMode() : 'require_approval';
    const policies = enabled ? (await this.store.listPolicies()).filter((p) => p.enabled) : [];
    const limits = limitFor(await this.store.listLimits(), agentId, category);
    const now = this.nowMs();
    let limitExceeded = false;
    for (const l of limits) {
      if (l.max_recipients_per_action !== null && recipients > l.max_recipients_per_action) limitExceeded = true;
      if (l.max_per_hour !== null) {
        const u = await this.store.autoUsageSince(agentId, l.category, now - HOUR);
        if (u.count + 1 > l.max_per_hour) limitExceeded = true;
      }
      if (l.max_per_day !== null || l.max_amount_per_day_minor !== null) {
        const u = await this.store.autoUsageSince(agentId, l.category, now - DAY);
        if (l.max_per_day !== null && u.count + 1 > l.max_per_day) limitExceeded = true;
        // Suma dnia (anty-dzielenie): kwota tej akcji + suma dzisiejszych akcji automatycznych.
        if (l.max_amount_per_day_minor !== null && u.amountMinor + (amountMinor ?? 0n) > BigInt(l.max_amount_per_day_minor)) limitExceeded = true;
      }
    }
    const consent = isConsentRecordNeeded(category) ? await this.store.activeConsent(category as never) : null;
    const r = resolveApprovalMode({
      facts: { agentId, category, amountMinor, taint: env.taint.level },
      policies,
      fallback,
      floors: {
        killSwitchEngaged: ctx.killSwitchEngaged,
        untrustedExecParam: ctx.untrustedExecParam,
        consentRecorded: consent !== null,
        recipientBlocked: false,
        limitExceeded,
        incidentDegraded: false,
      },
    });
    return { ...r, category, amountMinor, recipients };
  }

  async recordAuto(env: Envelope, intentId: string, mode: 'auto' | 'auto_notify', r: ApprovalResolution, undoWindowSec: number): Promise<void> {
    await this.store.recordAutoAction({
      intentId,
      agentId: env.actor.id,
      category: r.category,
      mode,
      policyId: r.ruleId,
      policyVersion: r.policyVersion,
      rule: r.ruleId ? 'policy' : 'default',
      correlationId: env.correlation_id.replace(/^urn:uuid:/, ''),
      amountMinor: r.amountMinor,
      recipients: r.recipients,
      undoDeadline: undoWindowSec > 0 ? new Date(this.nowMs() + undoWindowSec * 1000).toISOString() : null,
    });
  }
}

function isConsentRecordNeeded(category: ResolvedCategory): boolean {
  return isConsentRequired(category);
}
