import { MgmtError, ServiceBase, addDays, dateField, intField, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { IsmsStore } from './store.js';
import {
  ASSET_KINDS,
  CLASSIFICATIONS,
  EXCLUSION_REASONS,
  IMPLEMENTATIONS,
  ISMS_AGENT_ID,
  ISMS_SOA_INTENT,
  PLAN_KINDS,
  RTO_CLASSES,
  type Asset,
  type ContinuityPlan,
  type ExclusionReason,
  type Implementation,
  type PlanKind,
  type PlanTest,
  type RtoClass,
  type SoaDeclaration,
  type SoaEntry,
} from './types.js';

export interface IsmsServiceDeps extends BaseDeps {
  store: IsmsStore;
}

export interface DuePlan {
  plan: ContinuityPlan;
  reason: 'never_tested' | 'last_failed' | 'overdue';
  lastPassedOn: string | null;
}

const CONTROL_RE = /^A\.[5-8]\.\d{1,2}$/;

/** ISMS: aktywa, SoA i plany BCP/DR. Agent przygotowuje i proponuje; akceptacja SoA i wyniki testow tylko czlowiek. */
export class IsmsService extends ServiceBase {
  private readonly s: IsmsStore;
  constructor(d: IsmsServiceDeps) {
    super(d);
    this.s = d.store;
  }

  // ---- aktywa ----

  /** Idempotentnie po (rodzaj, nazwa). */
  async registerAsset(input: { kind: string; title: string; ownerRef: string; classification: string }, actor: MgmtActor): Promise<{ asset: Asset; created: boolean }> {
    const row: Asset = {
      id: this.id(),
      kind: oneOf(ASSET_KINDS, input.kind, 'Rodzaj aktywa'),
      title: textField(input.title, 'Nazwa aktywa'),
      ownerRef: uuidField(input.ownerRef, 'Wlasciciel'),
      classification: oneOf(CLASSIFICATIONS, input.classification, 'Klasyfikacja'),
      status: 'active',
      retiredBy: null,
      retiredAt: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.assets.insert(row, ['kind', 'title']);
    if (res.created) await this.audit(actor, 'isms.asset.registered', { asset_id: res.row.id, kind: row.kind });
    return { asset: res.row, created: res.created };
  }

  /** Podniesienie klasyfikacji moze zrobic agent; obnizenie tylko czlowiek. */
  async classifyAsset(assetId: string, classification: string, actor: MgmtActor): Promise<Asset> {
    const next = oneOf(CLASSIFICATIONS, classification, 'Klasyfikacja');
    const a = await this.mustAsset(assetId);
    if (a.status !== 'active') throw new MgmtError('CONFLICT', 'Aktywo wycofane.');
    if (a.classification === next) return a;
    if (CLASSIFICATIONS.indexOf(next) < CLASSIFICATIONS.indexOf(a.classification)) this.requireHuman(actor, 'Obnizenie klasyfikacji aktywa');
    const upd = await this.s.assets.update(a.id, { classification: next }, { status: 'active' });
    await this.audit(actor, 'isms.asset.classified', { asset_id: a.id, classification: next });
    return upd ?? a;
  }

  /** Wycofanie aktywa: czlowiek; blokada, gdy aktywny plan BCP/DR sie do niego odwoluje. */
  async retireAsset(assetId: string, actor: MgmtActor): Promise<Asset> {
    this.requireHuman(actor, 'Wycofanie aktywa');
    const a = await this.mustAsset(assetId);
    if (a.status === 'retired') throw new MgmtError('CONFLICT', 'Aktywo juz wycofane.');
    const used = (await this.s.plans.list({ assetId: a.id, status: 'active' })).length;
    if (used > 0) throw new MgmtError('CONFLICT', 'Aktywo ma aktywne plany ciaglosci.');
    const upd = await this.s.assets.update(a.id, { status: 'retired', retiredBy: actor.id, retiredAt: this.nowIso() }, { status: 'active' });
    if (!upd) throw new MgmtError('CONFLICT', 'Aktywo juz wycofane.');
    await this.audit(actor, 'isms.asset.retired', { asset_id: a.id });
    return upd;
  }

  private async mustAsset(id: string): Promise<Asset> {
    const a = await this.s.assets.get(id);
    if (!a) throw new MgmtError('NOT_FOUND', 'Nie znaleziono aktywa.');
    return a;
  }

  // ---- deklaracja stosowania ----

  /** Nowa wersja robocza: kopia wpisow ostatniej zaakceptowanej. Naraz tylko jedna otwarta wersja. */
  async createDeclaration(actor: MgmtActor): Promise<{ declaration: SoaDeclaration; copied: number }> {
    const all = await this.s.declarations.list();
    if (all.some((d) => d.status !== 'accepted')) throw new MgmtError('CONFLICT', 'Istnieje otwarta wersja deklaracji.');
    const last = all.filter((d) => d.status === 'accepted').sort((a, b) => b.version - a.version)[0];
    const res = await this.s.declarations.insert({ id: this.id(), version: (last?.version ?? 0) + 1, status: 'draft', acceptedBy: null, acceptedAt: null, createdAt: this.nowIso() }, ['version']);
    if (!res.created) throw new MgmtError('CONFLICT', 'Wersja deklaracji juz istnieje.');
    let copied = 0;
    if (last) {
      for (const e of await this.s.entries.list({ declarationId: last.id })) {
        await this.s.entries.insert({ ...e, id: this.id(), declarationId: res.row.id, createdAt: this.nowIso() }, ['declarationId', 'controlRef']);
        copied += 1;
      }
    }
    await this.audit(actor, 'isms.soa.created', { declaration_id: res.row.id, version: res.row.version, copied });
    return { declaration: res.row, copied };
  }

  /** Wpis dla kontroli Aneksu A (A.5-A.8); powtorzenie nadpisuje ten sam wpis. Tylko w wersji roboczej. */
  async upsertEntry(
    input: { declarationId: string; controlRef: string; applicable: boolean; implementation?: string | null; exclusionReason?: string | null },
    actor: MgmtActor,
  ): Promise<{ entry: SoaEntry; created: boolean }> {
    const d = await this.s.declarations.get(input.declarationId);
    if (!d) throw new MgmtError('NOT_FOUND', 'Nie znaleziono deklaracji.');
    if (d.status !== 'draft') throw new MgmtError('CONFLICT', 'Deklaracja nie jest wersja robocza.');
    if (!CONTROL_RE.test(input.controlRef)) throw new MgmtError('INVALID', 'Zly identyfikator kontroli (A.5-A.8).');
    let implementation: Implementation | null = null;
    let reason: ExclusionReason | null = null;
    if (input.applicable) {
      implementation = oneOf(IMPLEMENTATIONS, input.implementation, 'Stan wdrozenia');
      if (input.exclusionReason) throw new MgmtError('INVALID', 'Kontrola stosowana nie ma powodu wylaczenia.');
    } else {
      reason = oneOf(EXCLUSION_REASONS, input.exclusionReason, 'Powod wylaczenia');
      if (input.implementation) throw new MgmtError('INVALID', 'Kontrola wylaczona nie ma stanu wdrozenia.');
    }
    const ex = (await this.s.entries.list({ declarationId: d.id, controlRef: input.controlRef }))[0];
    if (ex) {
      const upd = await this.s.entries.update(ex.id, { applicable: input.applicable, implementation, exclusionReason: reason });
      return { entry: upd ?? ex, created: false };
    }
    const res = await this.s.entries.insert({ id: this.id(), declarationId: d.id, controlRef: input.controlRef, applicable: input.applicable, implementation, exclusionReason: reason, createdAt: this.nowIso() }, ['declarationId', 'controlRef']);
    await this.audit(actor, 'isms.soa.entry_set', { declaration_id: d.id, control_ref: input.controlRef });
    return { entry: res.row, created: res.created };
  }

  /** Propozycja akceptacji: tylko pozycja w inboxie (intent.isms.soa_accept); status "proposed", nie "accepted". */
  async proposeAcceptance(declarationId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const d = await this.s.declarations.get(declarationId);
    if (!d) throw new MgmtError('NOT_FOUND', 'Nie znaleziono deklaracji.');
    if (d.status !== 'draft') throw new MgmtError('CONFLICT', 'Deklaracja nie jest wersja robocza.');
    const n = (await this.s.entries.list({ declarationId: d.id })).length;
    if (n < 1) throw new MgmtError('CONFLICT', 'Deklaracja nie ma zadnych wpisow.');
    const upd = await this.s.declarations.update(d.id, { status: 'proposed' }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Deklaracja zmieniona rownolegle.');
    const intentId = await this.propose(actor, ISMS_AGENT_ID, ISMS_SOA_INTENT, { declaration_id: d.id, version: d.version, entry_count: n });
    await this.audit(actor, 'isms.soa.proposed', { declaration_id: d.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: akceptacja (niezmienna wersja) lub zwrot do wersji roboczej. */
  async decideDeclaration(declarationId: string, accept: boolean, actor: MgmtActor): Promise<SoaDeclaration> {
    this.requireHuman(actor, 'Akceptacja deklaracji stosowania');
    const d = await this.s.declarations.get(declarationId);
    if (!d) throw new MgmtError('NOT_FOUND', 'Nie znaleziono deklaracji.');
    if (d.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanej deklaracji.');
    const patch = accept ? { status: 'accepted' as const, acceptedBy: actor.id, acceptedAt: this.nowIso() } : { status: 'draft' as const };
    const upd = await this.s.declarations.update(d.id, patch, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Deklaracja zmieniona rownolegle.');
    await this.audit(actor, accept ? 'isms.soa.accepted' : 'isms.soa.returned', { declaration_id: d.id });
    return upd;
  }

  // ---- BCP/DR ----

  /** Idempotentnie po (rodzaj, nazwa). */
  async registerPlan(
    input: { kind: string; title: string; assetId?: string | null; rtoClass: string; testIntervalDays?: number; ownerRef: string },
    actor: MgmtActor,
  ): Promise<{ plan: ContinuityPlan; created: boolean }> {
    const kind: PlanKind = oneOf(PLAN_KINDS, input.kind, 'Rodzaj planu');
    const rto: RtoClass = oneOf(RTO_CLASSES, input.rtoClass, 'Klasa RTO');
    let assetId: string | null = null;
    if (input.assetId) {
      const a = await this.mustAsset(uuidField(input.assetId, 'Aktywo'));
      if (a.status !== 'active') throw new MgmtError('CONFLICT', 'Aktywo wycofane.');
      assetId = a.id;
    }
    const res = await this.s.plans.insert(
      {
        id: this.id(),
        kind,
        title: textField(input.title, 'Nazwa planu'),
        assetId,
        rtoClass: rto,
        testIntervalDays: input.testIntervalDays === undefined ? 365 : intField(input.testIntervalDays, 'Interwal testow', 30, 730),
        ownerRef: uuidField(input.ownerRef, 'Wlasciciel'),
        status: 'active',
        createdAt: this.nowIso(),
      },
      ['kind', 'title'],
    );
    if (res.created) await this.audit(actor, 'isms.plan.registered', { plan_id: res.row.id, kind });
    return { plan: res.row, created: res.created };
  }

  /** Termin testu planu (nie w przeszlosci); idempotentnie po (plan, dzien). */
  async scheduleTest(planId: string, plannedOn: string, actor: MgmtActor): Promise<{ test: PlanTest; created: boolean }> {
    const plan = await this.s.plans.get(planId);
    if (!plan) throw new MgmtError('NOT_FOUND', 'Nie znaleziono planu.');
    if (plan.status !== 'active') throw new MgmtError('CONFLICT', 'Plan wycofany.');
    const day = dateField(plannedOn, 'Termin testu');
    if (day < this.today()) throw new MgmtError('INVALID', 'Termin testu w przeszlosci.');
    const res = await this.s.tests.insert({ id: this.id(), planId: plan.id, plannedOn: day, status: 'planned', executedBy: null, executedOn: null, createdAt: this.nowIso() }, ['planId', 'plannedOn']);
    if (res.created) await this.audit(actor, 'isms.test.scheduled', { plan_id: plan.id, planned_on: day });
    return { test: res.row, created: res.created };
  }

  /** Wynik testu zapisuje wylacznie czlowiek; data wykonania nie z przyszlosci; wynik jest ostateczny. */
  async recordTestResult(testId: string, passed: boolean, executedOn: string, actor: MgmtActor): Promise<PlanTest> {
    this.requireHuman(actor, 'Wynik testu planu');
    const t = await this.s.tests.get(testId);
    if (!t) throw new MgmtError('NOT_FOUND', 'Nie znaleziono testu.');
    const day = dateField(executedOn, 'Data wykonania');
    if (day > this.today()) throw new MgmtError('INVALID', 'Data wykonania w przyszlosci.');
    const upd = await this.s.tests.update(t.id, { status: passed ? 'passed' : 'failed', executedBy: actor.id, executedOn: day }, { status: 'planned' });
    if (!upd) throw new MgmtError('CONFLICT', 'Test nie jest w stanie planowanym.');
    await this.audit(actor, passed ? 'isms.test.passed' : 'isms.test.failed', { test_id: t.id, plan_id: t.planId });
    return upd;
  }

  async cancelTest(testId: string, actor: MgmtActor): Promise<PlanTest> {
    this.requireHuman(actor, 'Anulowanie testu');
    const upd = await this.s.tests.update(testId, { status: 'cancelled' }, { status: 'planned' });
    if (!upd) throw new MgmtError('CONFLICT', 'Test nie istnieje lub nie jest planowany.');
    await this.audit(actor, 'isms.test.cancelled', { test_id: testId });
    return upd;
  }

  /** Plany wymagajace testu: nigdy nie testowane, ostatni test nieudany albo ostatni udany starszy niz interwal. */
  async duePlans(): Promise<DuePlan[]> {
    const today = this.today();
    const out: DuePlan[] = [];
    for (const plan of await this.s.plans.list({ status: 'active' })) {
      const done = (await this.s.tests.list({ planId: plan.id })).filter((t) => (t.status === 'passed' || t.status === 'failed') && t.executedOn !== null);
      done.sort((a, b) => (a.executedOn ?? '').localeCompare(b.executedOn ?? '') || (a.status === 'failed' ? 1 : -1));
      const last = done.at(-1);
      const lastPassedOn = done.filter((t) => t.status === 'passed').at(-1)?.executedOn ?? null;
      if (!last) out.push({ plan, reason: 'never_tested', lastPassedOn });
      else if (last.status === 'failed') out.push({ plan, reason: 'last_failed', lastPassedOn });
      else if (lastPassedOn !== null && addDays(lastPassedOn, plan.testIntervalDays) <= today) out.push({ plan, reason: 'overdue', lastPassedOn });
    }
    return out;
  }
}
