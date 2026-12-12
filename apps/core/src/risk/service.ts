import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { DpiaState, RiskPorts } from './ports.js';
import type { RiskStore } from './store.js';
import {
  RISK_ACCEPT_INTENT,
  RISK_AGENT_ID,
  RISK_CATEGORIES,
  RISK_LINK_KINDS,
  RISK_TREATMENTS,
  SCALE_MAX,
  SCALE_MIN,
  type HeatCell,
  type Risk,
  type RiskAppetite,
  type RiskCategory,
  type RiskLink,
  type RiskLinkKind,
  type RiskTreatment,
} from './types.js';

export type RiskErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class RiskError extends Error {
  constructor(
    readonly code: RiskErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RiskError';
  }
}

export interface RiskActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface RiskServiceDeps {
  clock: Clock;
  store: RiskStore;
  inbox: InboxSink;
  audit: AuditSink;
  ports: RiskPorts;
  newId?: () => string;
}

/** Prog oceny, od ktorego ryzyko compliance wymaga powiazanej DPIA. */
export const DPIA_REQUIRED_SCORE = 15;

const isScale = (n: unknown): n is number => typeof n === 'number' && Number.isInteger(n) && n >= SCALE_MIN && n <= SCALE_MAX;

/** Rejestr ryzyk (ISO 31000). Agent ocenia i proponuje; akceptacja ryzyka i apetyt tylko czlowiek. */
export class RiskService {
  private readonly id: () => string;
  constructor(private readonly d: RiskServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }
  private async audit(actor: RiskActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }
  private requireHuman(actor: RiskActor, what: string): void {
    if (actor.kind !== 'human') throw new RiskError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }
  private async must(id: string): Promise<Risk> {
    const r = await this.d.store.getRisk(id);
    if (!r) throw new RiskError('NOT_FOUND', 'Nie znaleziono ryzyka.');
    if (r.status === 'closed') throw new RiskError('CONFLICT', 'Ryzyko zamkniete.');
    return r;
  }

  /** Rejestracja ryzyka; to samo ryzyko (wlasciciel, kategoria, tytul) drugi raz zwraca istniejace. */
  async registerRisk(input: { title: string; category: RiskCategory; ownerId: string }, actor: RiskActor): Promise<{ risk: Risk; created: boolean }> {
    const title = input.title.trim();
    if (title.length < 1 || title.length > 200) throw new RiskError('INVALID', 'Tytul ryzyka: 1-200 znakow.');
    if (!RISK_CATEGORIES.includes(input.category)) throw new RiskError('INVALID', 'Nieznana kategoria ryzyka.');
    if (!input.ownerId) throw new RiskError('INVALID', 'Brak wlasciciela ryzyka.');
    const now = this.nowIso();
    const res = await this.d.store.insertRisk({
      id: this.id(),
      title,
      category: input.category,
      ownerId: input.ownerId,
      likelihood: null,
      impact: null,
      score: null,
      status: 'identified',
      treatment: null,
      decidedBy: null,
      createdAt: now,
      updatedAt: now,
    });
    if (res.created) await this.audit(actor, 'risk.registered', { risk_id: res.risk.id, category: input.category });
    return res;
  }

  /** Ocena (skale 1-5); moze ja zrobic agent. Ponowna ocena aktualizuje wynik i cofa status zaakceptowany do ocenionego. */
  async assess(riskId: string, likelihood: number, impact: number, actor: RiskActor): Promise<Risk> {
    if (!isScale(likelihood) || !isScale(impact)) throw new RiskError('INVALID', `Skala ${SCALE_MIN}-${SCALE_MAX} (liczby calkowite).`);
    const r = await this.must(riskId);
    const next = await this.d.store.updateRisk(r.id, { likelihood, impact, score: likelihood * impact, status: 'assessed', treatment: null, decidedBy: null, updatedAt: this.nowIso() });
    await this.audit(actor, 'risk.assessed', { risk_id: r.id, score: likelihood * impact });
    return next ?? r;
  }

  /** Apetyt per kategoria (1-25): tylko czlowiek. */
  async setAppetite(category: RiskCategory, maxScore: number, actor: RiskActor): Promise<RiskAppetite> {
    this.requireHuman(actor, 'Ustalenie apetytu na ryzyko');
    if (!RISK_CATEGORIES.includes(category)) throw new RiskError('INVALID', 'Nieznana kategoria ryzyka.');
    if (!Number.isInteger(maxScore) || maxScore < 1 || maxScore > SCALE_MAX * SCALE_MAX) throw new RiskError('INVALID', 'Apetyt: 1-25.');
    const a: RiskAppetite = { category, maxScore, setBy: actor.id, setAt: this.nowIso() };
    await this.d.store.setAppetite(a);
    await this.audit(actor, 'risk.appetite.set', { category, max_score: maxScore });
    return a;
  }

  private async appetiteFor(category: RiskCategory): Promise<number | undefined> {
    return (await this.d.store.listAppetite()).find((a) => a.category === category)?.maxScore;
  }

  /** Propozycja postepowania z ryzykiem. Akceptacja (accept) trafia do inboxu jako intent.risk.accept z informacja o przekroczeniu apetytu. */
  async proposeTreatment(riskId: string, treatment: RiskTreatment, actor: RiskActor): Promise<{ risk: Risk; intentId: string | null; aboveAppetite: boolean }> {
    if (!RISK_TREATMENTS.includes(treatment)) throw new RiskError('INVALID', 'Nieznany sposob postepowania.');
    const r = await this.must(riskId);
    if (r.score === null) throw new RiskError('CONFLICT', 'Najpierw ocena ryzyka.');
    const max = await this.appetiteFor(r.category);
    const aboveAppetite = max === undefined || r.score > max;
    const next = (await this.d.store.updateRisk(r.id, { treatment, status: 'treatment_proposed', decidedBy: null, updatedAt: this.nowIso() })) ?? r;
    let intentId: string | null = null;
    if (treatment === 'accept') {
      intentId = this.id();
      await this.d.inbox.enqueue({
        intentId,
        agentId: actor.kind === 'agent' ? actor.id : RISK_AGENT_ID,
        type: RISK_ACCEPT_INTENT,
        requiresContentPreview: true,
        payload: { risk_id: r.id, category: r.category, score: r.score, above_appetite: aboveAppetite },
        taint: 'internal',
      });
    }
    await this.audit(actor, 'risk.treatment.proposed', { risk_id: r.id, treatment, above_appetite: aboveAppetite });
    return { risk: next, intentId, aboveAppetite };
  }

  /** Decyzja czlowieka: accept => 'accepted', inne => 'treated'. Akceptacja powyzej apetytu (lub bez ustalonego apetytu) wymaga innego czlowieka niz wlasciciel. */
  async decideTreatment(riskId: string, actor: RiskActor): Promise<Risk> {
    this.requireHuman(actor, 'Decyzja o postepowaniu z ryzykiem');
    const r = await this.must(riskId);
    if (r.status !== 'treatment_proposed' || r.treatment === null || r.score === null) throw new RiskError('CONFLICT', 'Brak zaproponowanego postepowania.');
    if (r.treatment === 'accept') {
      const max = await this.appetiteFor(r.category);
      if ((max === undefined || r.score > max) && actor.id === r.ownerId) throw new RiskError('FORBIDDEN', 'Wlasciciel nie akceptuje ryzyka powyzej apetytu.');
    }
    const next = await this.d.store.updateRisk(r.id, { status: r.treatment === 'accept' ? 'accepted' : 'treated', decidedBy: actor.id, updatedAt: this.nowIso() });
    await this.audit(actor, 'risk.treatment.decided', { risk_id: r.id, treatment: r.treatment });
    return next ?? r;
  }

  async closeRisk(riskId: string, actor: RiskActor): Promise<Risk> {
    this.requireHuman(actor, 'Zamkniecie ryzyka');
    const r = await this.must(riskId);
    const next = await this.d.store.updateRisk(r.id, { status: 'closed', decidedBy: actor.id, updatedAt: this.nowIso() });
    await this.audit(actor, 'risk.closed', { risk_id: r.id });
    return next ?? r;
  }

  /** Mapa ciepla 5x5: liczba ocenionych, niezamknietych ryzyk w kazdej komorce (puste komorki tez zwracane). */
  async heatMap(): Promise<HeatCell[]> {
    const counts = new Map<string, number>();
    for (const r of await this.d.store.listRisks()) {
      if (r.status === 'closed' || r.likelihood === null || r.impact === null) continue;
      const k = `${r.likelihood}:${r.impact}`;
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    const cells: HeatCell[] = [];
    for (let l = SCALE_MIN; l <= SCALE_MAX; l += 1) for (let i = SCALE_MIN; i <= SCALE_MAX; i += 1) cells.push({ likelihood: l, impact: i, count: counts.get(`${l}:${i}`) ?? 0 });
    return cells;
  }

  /** Ryzyka powyzej apetytu; brak ustalonego apetytu dla kategorii = przekroczenie (fail closed). Zaakceptowane i zamkniete pomijane. */
  async appetiteBreaches(): Promise<Risk[]> {
    const app = new Map((await this.d.store.listAppetite()).map((a) => [a.category, a.maxScore]));
    return (await this.d.store.listRisks()).filter((r) => r.score !== null && r.status !== 'closed' && r.status !== 'accepted' && r.score > (app.get(r.category) ?? 0));
  }

  /** Powiazanie ryzyka z DPIA, projektem lub procesem; obiekt musi istniec w porcie. Idempotentne. */
  async linkRisk(riskId: string, kind: RiskLinkKind, refId: string, actor: RiskActor): Promise<{ link: RiskLink; created: boolean }> {
    if (!RISK_LINK_KINDS.includes(kind)) throw new RiskError('INVALID', 'Nieznany rodzaj powiazania.');
    if (!refId) throw new RiskError('INVALID', 'Brak identyfikatora obiektu.');
    const r = await this.must(riskId);
    const exists = kind === 'dpia' ? (await this.d.ports.dpia.status(refId)) !== undefined : kind === 'project' ? await this.d.ports.project.exists(refId) : await this.d.ports.process.exists(refId);
    if (!exists) throw new RiskError('NOT_FOUND', 'Nie znaleziono obiektu do powiazania.');
    const res = await this.d.store.insertLink({ riskId: r.id, kind, refId, createdAt: this.nowIso() });
    if (res.created) await this.audit(actor, 'risk.linked', { risk_id: r.id, kind, ref_id: refId });
    return res;
  }

  /** Ryzyka danego projektu/procesu/DPIA, posortowane malejaco po ocenie. */
  async risksFor(kind: RiskLinkKind, refId: string): Promise<Risk[]> {
    const out: Risk[] = [];
    for (const id of await this.d.store.risksByRef(kind, refId)) {
      const r = await this.d.store.getRisk(id);
      if (r && r.status !== 'closed') out.push(r);
    }
    return out.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));
  }

  /** Powiazane DPIA ze statusem z portu (undefined = DPIA zniknela). */
  async dpiaStatuses(riskId: string): Promise<Array<{ dpiaId: string; status: DpiaState | undefined }>> {
    const out: Array<{ dpiaId: string; status: DpiaState | undefined }> = [];
    for (const l of await this.d.store.listLinks(riskId)) if (l.kind === 'dpia') out.push({ dpiaId: l.refId, status: await this.d.ports.dpia.status(l.refId) });
    return out;
  }

  /** Luki DPIA: ryzyka compliance z wysoka ocena bez zatwierdzonej DPIA. */
  async dpiaGaps(): Promise<Risk[]> {
    const gaps: Risk[] = [];
    for (const r of await this.d.store.listRisks()) {
      if (r.category !== 'compliance' || r.status === 'closed' || (r.score ?? 0) < DPIA_REQUIRED_SCORE) continue;
      const st = await this.dpiaStatuses(r.id);
      if (!st.some((s) => s.status === 'approved')) gaps.push(r);
    }
    return gaps;
  }
}
