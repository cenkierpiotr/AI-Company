import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { CORE_DEPARTMENTS, PROFILE_IDS, type DepartmentCode, type ProfileId } from '../profiles/types.js';
import type { IndustryStore } from './store.js';
import { INDUSTRY_AGENT_ID, INDUSTRY_APPLY_INTENT, INDUSTRY_IDS, type IndustryId, type IndustryMode, type IndustryPack, type IndustryPlan, type IndustrySelection } from './types.js';

export type IndustryErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN';
export class IndustryError extends Error {
  constructor(
    readonly code: IndustryErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IndustryError';
  }
}

export interface IndustryActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

/** Port do modulu profiles: odczyt biezacego stanu i wlaczanie dzialow (tylko w trybie live). */
export interface IndustryHostPort {
  profile(): Promise<ProfileId | undefined>;
  enabledDepartments(): Promise<DepartmentCode[]>;
  enableDepartment(code: DepartmentCode, actor: IndustryActor): Promise<void>;
}

/** Adapter fake: tryb draft i testy. Zapamietuje wywolania wlaczenia. */
export class FakeIndustryHostPort implements IndustryHostPort {
  readonly enabled: DepartmentCode[];
  readonly calls: DepartmentCode[] = [];
  constructor(
    private readonly prof: ProfileId | undefined = undefined,
    enabled: readonly DepartmentCode[] = CORE_DEPARTMENTS,
  ) {
    this.enabled = [...enabled];
  }
  async profile(): Promise<ProfileId | undefined> {
    return this.prof;
  }
  async enabledDepartments(): Promise<DepartmentCode[]> {
    return [...this.enabled];
  }
  async enableDepartment(code: DepartmentCode): Promise<void> {
    this.calls.push(code);
    if (!this.enabled.includes(code)) this.enabled.push(code);
  }
}

export interface IndustryServiceDeps {
  clock: Clock;
  store: IndustryStore;
  packs: Readonly<Record<IndustryId, IndustryPack>>;
  host: IndustryHostPort;
  inbox: InboxSink;
  audit: AuditSink;
  mode: IndustryMode;
  newId?: () => string;
}

/** Pakiety branzowe: lista, plan, propozycja i zastosowanie (tylko czlowiek). Pakiet nigdy nie wylacza dzialu ani nie wlacza flag wykonawczych. */
export class IndustryService {
  private readonly id: () => string;
  constructor(private readonly d: IndustryServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private requireHuman(actor: IndustryActor, what: string): void {
    if (actor.kind !== 'human') throw new IndustryError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }

  private pack(industry: string): IndustryPack {
    if (!(INDUSTRY_IDS as readonly string[]).includes(industry)) throw new IndustryError('INVALID', 'Nieznana branza.');
    return this.d.packs[industry as IndustryId];
  }

  listPacks(): IndustryPack[] {
    return INDUSTRY_IDS.map((id) => this.d.packs[id]);
  }

  getPack(industry: string): IndustryPack {
    return this.pack(industry);
  }

  /** Plan zastosowania pakietu bez zadnych zmian. */
  async plan(industry: string): Promise<IndustryPlan> {
    const pack = this.pack(industry);
    const enabled = new Set(await this.d.host.enabledDepartments());
    const profile = await this.d.host.profile();
    return {
      industry: pack.id,
      enableDepartments: pack.departments.filter((x) => !enabled.has(x)),
      alreadyEnabled: pack.departments.filter((x) => enabled.has(x)),
      processes: [...pack.processes],
      agentRoles: [...pack.agentRoles],
      compliance: [...pack.compliance],
      recommendedFlags: Object.fromEntries(Object.entries(pack.flags).filter((e): e is [string, boolean] => typeof e[1] === 'boolean')),
      profileBelowMinimum: profile !== undefined && PROFILE_IDS.indexOf(profile) < PROFILE_IDS.indexOf(pack.minProfile),
    };
  }

  /** Propozycja (agent lub czlowiek): tylko pozycja w inboxie, bez zmiany stanu. */
  async propose(input: { industry: string }, actor: IndustryActor): Promise<{ intentId: string; plan: IndustryPlan }> {
    const plan = await this.plan(input.industry);
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : INDUSTRY_AGENT_ID,
      type: INDUSTRY_APPLY_INTENT,
      requiresContentPreview: true,
      payload: { industry: plan.industry, enable_departments: plan.enableDepartments },
      taint: 'internal',
    });
    await this.d.audit.append({ actor, action: 'industry.apply.proposed', meta: { industry: plan.industry, intent_id: intentId } });
    return { intentId, plan };
  }

  /** Zastosowanie: tylko czlowiek. Draft zapisuje wybor i dziennik; live dodatkowo wlacza brakujace dzialy (nigdy nie wylacza). */
  async apply(input: { industry: string }, actor: IndustryActor): Promise<{ selection: IndustrySelection; plan: IndustryPlan; mode: IndustryMode }> {
    this.requireHuman(actor, 'Zastosowanie pakietu branzowego');
    const plan = await this.plan(input.industry);
    const now = this.d.clock.now().toISOString();
    let added = 0;
    if (this.d.mode === 'live') {
      for (const code of plan.enableDepartments) {
        await this.d.host.enableDepartment(code, actor);
        added += 1;
      }
    }
    const selection: IndustrySelection = { industry: plan.industry, updatedAt: now, updatedBy: actor.id };
    await this.d.store.saveSelection(selection);
    await this.d.store.appendLog({ id: this.id(), industry: plan.industry, mode: this.d.mode, departmentsAdded: added, appliedAt: now, appliedBy: actor.id });
    await this.d.audit.append({ actor, action: 'industry.applied', meta: { industry: plan.industry, mode: this.d.mode, departments_added: added, profile_below_minimum: plan.profileBelowMinimum } });
    return { selection, plan, mode: this.d.mode };
  }

  async getState(): Promise<{ selection: IndustrySelection | undefined; mode: IndustryMode; compliance: string[] }> {
    const selection = await this.d.store.getSelection();
    return { selection, mode: this.d.mode, compliance: selection ? [...this.d.packs[selection.industry].compliance] : [] };
  }
}
