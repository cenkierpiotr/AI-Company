import { createHash, randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { generatePersonas, type Persona } from './persona-catalog.js';
import { searchPersonas, type PersonaHit, type PersonaQuery } from './persona-match.js';
import { buildRoleDraft, interviewFingerprint, SipocInterviewSchema, type SipocInterview, type StyleDraft } from './sipoc.js';
import type { AgentActivationPort } from './activation.js';
import { contentFromProject, customRoleFingerprint, interviewFromProject } from './custom-role-hire.js';
import type { CustomRoleProject, CustomRoleRequest } from './custom-role.js';
import type { RoleDraft, RoleDraftStore } from './store.js';

export const HIRE_INTENT = 'ai_hr.hire';
const AI_HR_AGENT_ID = '00000000-0000-4000-8000-000000000a08';

export class AiHrError extends Error {
  constructor(
    public readonly code: 'INVALID' | 'NOT_FOUND' | 'CONFLICT' | 'NOT_APPROVED' | 'STYLE_CONFLICT' | 'NO_PERSONA',
    message: string,
  ) {
    super(message);
  }
}

/** Port zatrudnienia: tworzy tozsamosc agenta + wersje profilu + przypisanie do zespolu (idempotentnie wg draftId). */
export interface AgentHirePort {
  hire(spec: { draftId: string; jobTitle: string; roleCode: string; style: StyleDraft; teamId: string | null }): Promise<{ identityId: string; created: boolean }>;
}

/** Odczyt decyzji z inboxu (InboxStore.get). */
export interface ApprovalLookup {
  get(id: string): Promise<{ intentId: string; type: string; status: string } | null>;
}

export interface AiHrActor {
  kind: 'human';
  id: string;
}

export interface AiHrDeps {
  clock: Clock;
  store: RoleDraftStore;
  inbox: InboxSink;
  approvals: ApprovalLookup;
  hirePort: AgentHirePort;
  audit: AuditSink;
  /** Opcjonalna aktywacja agenta po zatrudnieniu (brak = status bez zmian, zachowanie wsteczne). */
  activation?: AgentActivationPort;
  /** Auto-akredytacja po aktywacji (ACOS_AUTO_ACCREDIT); brak = wylaczona. Blad nie psuje zatrudnienia, trafia do audytu. */
  autoAccredit?: (draftId: string, actorId: string) => Promise<{ status: string; granted: string[] }>;
  catalog?: readonly Persona[];
  id?: () => string;
}

/** UUID wyprowadzony deterministycznie (intencja inboxu per szkic: ponowna prosba nie dubluje pozycji). */
export function intentIdFor(draftId: string): string {
  const h = createHash('sha1').update(`ai-hr-hire:${draftId}`).digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

export class AiHrService {
  private readonly catalog: readonly Persona[];
  private readonly newId: () => string;

  constructor(private readonly d: AiHrDeps) {
    this.catalog = d.catalog ?? generatePersonas();
    this.newId = d.id ?? randomUUID;
  }

  private async audit(actor: AiHrActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor: { kind: 'human', id: actor.id }, action, meta });
  }

  searchPersonas(q: PersonaQuery): PersonaHit[] {
    return searchPersonas(this.catalog, q);
  }

  getPersona(id: string): Persona | undefined {
    return this.catalog.find((p) => p.id === id);
  }

  /** Wywiad SIPOC -> szkic roli (status draft). Idempotentny po odcisku wywiadu. */
  async submitInterview(raw: unknown, actor: AiHrActor, opts: { catalog?: readonly Persona[] } = {}): Promise<{ draft: RoleDraft; replayed: boolean }> {
    const parsed = SipocInterviewSchema.safeParse(raw);
    if (!parsed.success) throw new AiHrError('INVALID', `Niepoprawny wywiad SIPOC: ${parsed.error.issues.map((i) => i.path.join('.')).join(', ')}.`);
    const interview: SipocInterview = parsed.data;
    const fp = interviewFingerprint(interview);
    const existing = await this.d.store.findByFingerprint(fp);
    if (existing) return { draft: existing, replayed: true };
    const built = buildRoleDraft(interview, opts.catalog ?? this.catalog);
    if (!built.ok) throw new AiHrError('NO_PERSONA', 'Brak persony pasującej do roli; doprecyzuj wywiad lub dział.');
    const now = this.d.clock.now().toISOString();
    const draft: RoleDraft = {
      id: this.newId(),
      fingerprint: fp,
      status: 'draft',
      interview,
      content: built.content,
      teamId: null,
      intentId: null,
      hiredIdentityId: null,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    await this.d.store.save(draft);
    await this.audit(actor, 'ai_hr.role_drafted', { draft_id: draft.id, persona_id: built.content.persona.id });
    return { draft, replayed: false };
  }

  /**
   * ADR-0026: zatwierdzony projekt wlasnej roli -> szkic roli + prosba o zatrudnienie w inboxie (czeka na czlowieka, hr_hiring = require_approval).
   * Nie tworzy agenta. Idempotentne po identyfikatorze projektu roli.
   */
  async submitCustomRole(input: { customDraftId: string; project: CustomRoleProject; request: CustomRoleRequest }, actor: AiHrActor): Promise<{ draft: RoleDraft; replayed: boolean }> {
    const fp = customRoleFingerprint(input.customDraftId);
    const existing = await this.d.store.findByFingerprint(fp);
    if (existing) return { draft: existing, replayed: true };
    const now = this.d.clock.now().toISOString();
    const draft: RoleDraft = {
      id: this.newId(),
      fingerprint: fp,
      status: 'draft',
      interview: interviewFromProject(input.request, input.project),
      content: contentFromProject(input.request, input.project),
      teamId: null,
      intentId: null,
      hiredIdentityId: null,
      createdBy: actor.id,
      createdAt: now,
      updatedAt: now,
    };
    await this.d.store.save(draft);
    await this.audit(actor, 'ai_hr.role_drafted', { draft_id: draft.id, persona_id: draft.content.persona.id, custom_draft_id: input.customDraftId });
    const r = await this.requestHire(draft.id, {}, actor);
    return { draft: r.draft, replayed: false };
  }

  async listDrafts(limit = 50): Promise<RoleDraft[]> {
    return this.d.store.list(Math.max(1, Math.min(limit, 200)));
  }

  async getDraft(id: string): Promise<RoleDraft> {
    const d = await this.d.store.get(id);
    if (!d) throw new AiHrError('NOT_FOUND', 'Nie ma takiego szkicu roli.');
    return d;
  }

  /** Prosba o zatrudnienie: tylko pozycja w inboxie (WYSIWYA), bez zmiany stanu agentow. Idempotentna. */
  async requestHire(id: string, input: { teamId?: string }, actor: AiHrActor): Promise<{ draft: RoleDraft; replayed: boolean }> {
    const draft = await this.getDraft(id);
    if (draft.status !== 'draft') return { draft, replayed: true };
    const intentId = intentIdFor(draft.id);
    await this.d.inbox.enqueue({
      intentId,
      agentId: AI_HR_AGENT_ID,
      type: HIRE_INTENT,
      requiresContentPreview: true,
      taint: 'internal',
      payload: {
        draft_id: draft.id,
        job_title: draft.content.jobCard.title,
        persona_id: draft.content.persona.id,
        max_autonomy: draft.content.manifest.max_autonomy,
        tools: draft.content.manifest.tools,
        team_id: input.teamId ?? null,
      },
    });
    const next: RoleDraft = { ...draft, status: 'pending_approval', intentId, teamId: input.teamId ?? null, updatedAt: this.d.clock.now().toISOString() };
    await this.d.store.save(next);
    await this.audit(actor, 'ai_hr.hire_requested', { draft_id: draft.id, intent_id: intentId });
    return { draft: next, replayed: false };
  }

  /**
   * Zatrudnienie po zatwierdzeniu czlowieka: wymaga decyzji approved_draft w inboxie dla intencji tego szkicu.
   * Tworzy tozsamosc agenta, wersje profilu i przypisanie do zespolu przez port. Idempotentne (hired -> ten sam wynik).
   */
  async hire(id: string, input: { approvalId: string }, actor: AiHrActor): Promise<{ draft: RoleDraft; identityId: string; replayed: boolean }> {
    const draft = await this.getDraft(id);
    if (draft.status === 'hired' && draft.hiredIdentityId) {
      await this.activate(draft.id, actor);
      return { draft, identityId: draft.hiredIdentityId, replayed: true };
    }
    if (draft.status !== 'pending_approval' || !draft.intentId) throw new AiHrError('CONFLICT', 'Zatrudnienie wymaga wcześniejszej prośby o zatwierdzenie.');
    const approval = await this.d.approvals.get(input.approvalId);
    if (!approval || approval.type !== HIRE_INTENT || approval.intentId !== draft.intentId) throw new AiHrError('NOT_APPROVED', 'Zatwierdzenie nie dotyczy tego szkicu roli.');
    if (approval.status !== 'approved_draft') throw new AiHrError('NOT_APPROVED', 'Brak zatwierdzenia człowieka dla tego zatrudnienia.');
    let res: { identityId: string; created: boolean };
    try {
      res = await this.d.hirePort.hire({ draftId: draft.id, jobTitle: draft.content.jobCard.title, roleCode: draft.content.style.roleCode, style: draft.content.style, teamId: draft.teamId });
    } catch (e) {
      if (typeof e === 'object' && e !== null && 'code' in e && (e as { code: unknown }).code === 'VALIDATION_FAILED') {
        throw new AiHrError('STYLE_CONFLICT', 'Profil stylu persony koliduje z istniejącym agentem; wybierz inną personę lub doprecyzuj wywiad.');
      }
      if (typeof e === 'object' && e !== null && 'code' in e && (e as { code: unknown }).code === 'TEAM_NOT_FOUND') throw new AiHrError('INVALID', 'Nieznany zespół docelowy.');
      throw e;
    }
    const next: RoleDraft = { ...draft, status: 'hired', hiredIdentityId: res.identityId, updatedAt: this.d.clock.now().toISOString() };
    await this.d.store.save(next);
    await this.audit(actor, 'ai_hr.hired', { draft_id: draft.id, identity_id: res.identityId, approval_id: input.approvalId, created: res.created });
    await this.activate(draft.id, actor);
    return { draft: next, identityId: res.identityId, replayed: false };
  }

  /** Aktywacja po zatwierdzeniu (czlowiek zatwierdzil zatrudnienie). Zablokowana aktywacja nie psuje zatrudnienia, trafia do audytu. */
  private async activate(draftId: string, actor: AiHrActor): Promise<void> {
    if (!this.d.activation) return;
    const result = await this.d.activation.activate(draftId);
    if (result === 'activated' || result === 'already_active') await this.autoAccredit(draftId, actor);
    if (result === 'already_active') return;
    await this.audit(actor, result === 'activated' ? 'ai_hr.agent_activated' : 'ai_hr.agent_activation_blocked', { draft_id: draftId, result });
  }

  /** Idempotentna auto-akredytacja (nie cofa zawieszen, nie dubluje). Awaria = wpis audytu; backfill nadrabia zaleglosci. */
  private async autoAccredit(draftId: string, actor: AiHrActor): Promise<void> {
    if (!this.d.autoAccredit) return;
    try {
      await this.d.autoAccredit(draftId, actor.id);
    } catch {
      await this.audit(actor, 'ai_hr.auto_accreditation_failed', { draft_id: draftId, code: 'auto_accredit_failed' });
    }
  }
}
