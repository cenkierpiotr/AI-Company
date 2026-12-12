import { createHash, randomUUID } from 'node:crypto';
import { APPROVAL_PRESETS, type ActionCategory, type ApprovalMode, type AuditSink, type Clock } from '@acos/contracts';
import type { Persona } from '../ai-hr/persona-catalog.js';
import type { SipocInterview } from '../ai-hr/sipoc.js';
import type { AdminResult, PolicyActor } from '../policy/approval-policy-admin.js';
import { OFFICE_ROLES, OFFICE_ROLE_CODES, SmallTeamError, bossSupportApprovalModes, flagsOf, recommendStaff, type OfficeRole, type OfficeRoleCode, type SmallTeamFlag } from './catalog.js';
import type { SmallTeamApplication, SmallTeamStore } from './store.js';

// ADR-0027: zastosowanie presetu = polityki akceptacji (ADR-0025) + SZKICE zatrudnienia rol. Nic wiecej:
// nie wlacza flag wykonawczych ani modulow, nie tworzy agentow, nie wysyla prosb o zatrudnienie.

export interface SmallTeamPolicyPort {
  applyPreset(actor: PolicyActor, presetId: string, reason: unknown): Promise<AdminResult<{ applied: number }>>;
  setPolicy(actor: PolicyActor, raw: unknown, reason: unknown): Promise<AdminResult<unknown>>;
}

export interface SmallTeamHrPort {
  submitInterview(raw: unknown, actor: { kind: 'human'; id: string }, opts: { catalog: readonly Persona[] }): Promise<{ draft: { id: string }; replayed: boolean }>;
}

export class SmallTeamApplyError extends Error {
  constructor(readonly code: 'EMPTY' | 'POLICY_FAILED' | 'HR_FAILED', message: string) {
    super(message);
  }
}

export interface SmallTeamApplyResult {
  application: SmallTeamApplication;
  replayed: boolean;
  roles: OfficeRole[];
  policiesApplied: number;
  /** Zawsze puste: zastosowanie presetu nie wlacza zadnych flag (rekomendacje flag zostaja dla operatora). */
  flagsEnabled: [];
  recommendedFlags: Partial<Record<SmallTeamFlag, boolean>>;
}

export interface SmallTeamDeps {
  clock: Clock;
  store: SmallTeamStore;
  policies: SmallTeamPolicyPort;
  hr: SmallTeamHrPort;
  audit: AuditSink;
  personas: readonly Persona[];
  id?: () => string;
}

export const fingerprintOf = (roles: readonly OfficeRoleCode[]): string => createHash('sha256').update(JSON.stringify(['boss_support', [...roles].sort()])).digest('hex');

/** Wywiad SIPOC z definicji roli biurowej (deterministyczny; bez danych osobowych). */
export function interviewForRole(r: OfficeRole): SipocInterview {
  return {
    roleName: r.label,
    department: 'biuro',
    purpose: `${r.label}: ${r.duties.join('; ')}`.slice(0, 400),
    suppliers: ['Szef'],
    inputs: r.duties.slice(0, 3),
    process: [...r.duties.slice(0, 3), 'Przekazanie wyniku do akceptacji człowieka'].slice(0, 4),
    outputs: [`Wynik pracy: ${r.label}`.slice(0, 200)],
    customers: ['Szef'],
    ownerRef: 'Szef',
  };
}

export class SmallTeamService {
  private readonly newId: () => string;
  constructor(private readonly d: SmallTeamDeps) {
    this.newId = d.id ?? randomUUID;
  }

  /** answers undefined = caly preset (4 role); w przeciwnym razie obsada z kreatora. Idempotentne po zestawie rol. */
  async apply(input: { answers?: unknown; reason: string }, actor: PolicyActor): Promise<SmallTeamApplyResult> {
    const answers = input.answers;
    let roleCodes: OfficeRoleCode[];
    if (answers === undefined) roleCodes = [...OFFICE_ROLE_CODES];
    else {
      const rec = recommendStaff(answers);
      if (rec.empty) throw new SmallTeamApplyError('EMPTY', 'Kreator nie wskazał żadnej roli do obsadzenia.');
      roleCodes = rec.roles.map((r) => r.code);
    }
    const roles = roleCodes.map((c) => OFFICE_ROLES[c]);
    const fp = fingerprintOf(roleCodes);
    const base = { roles, flagsEnabled: [] as [], recommendedFlags: flagsOf(roleCodes) };
    const existing = await this.d.store.findByFingerprint(fp);
    if (existing) return { ...base, application: existing, replayed: true, policiesApplied: 0 };

    const reason = input.reason;
    const preset = await this.d.policies.applyPreset(actor, 'balanced', reason);
    if (!preset.ok) throw new SmallTeamApplyError('POLICY_FAILED', preset.message);
    let applied = preset.value.applied;
    const baseModes = APPROVAL_PRESETS.balanced.modes;
    const wanted = bossSupportApprovalModes();
    for (const [cat, mode] of Object.entries(wanted) as [ActionCategory, ApprovalMode][]) {
      if (baseModes[cat] === mode) continue;
      const r = await this.d.policies.setPolicy(actor, { scope: 'category', category: cat, mode }, `preset boss_support: ${reason}`);
      if (!r.ok) throw new SmallTeamApplyError('POLICY_FAILED', r.message);
      applied += 1;
    }

    const human = { kind: 'human' as const, id: actor.id };
    const hrDraftIds: string[] = [];
    for (const role of roles) {
      const persona = this.d.personas.find((p) => p.roleCode === role.personaRoleCode);
      if (!persona) throw new SmallTeamApplyError('HR_FAILED', `Brak persony ${role.personaRoleCode}.`);
      try {
        const r = await this.d.hr.submitInterview(interviewForRole(role), human, { catalog: [persona] });
        hrDraftIds.push(r.draft.id);
      } catch {
        throw new SmallTeamApplyError('HR_FAILED', `Nie udało się utworzyć szkicu roli: ${role.label}.`);
      }
    }
    const application: SmallTeamApplication = {
      id: this.newId(),
      fingerprint: fp,
      preset: 'boss_support',
      answers: answers === undefined ? null : (answers as Record<string, boolean>),
      roleCodes,
      hrDraftIds,
      appliedBy: actor.id,
      appliedAt: this.d.clock.now().toISOString(),
    };
    await this.d.store.save(application);
    await this.d.audit.append({ actor: human, action: 'small_team.preset_applied', meta: { application_id: application.id, preset: 'boss_support', roles: roleCodes.join(','), policies_applied: applied, hr_drafts: hrDraftIds.length, flags_enabled: 0 } });
    return { ...base, application, replayed: false, policiesApplied: applied };
  }
}

export { SmallTeamError };
