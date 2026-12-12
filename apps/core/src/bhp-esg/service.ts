import { MgmtError, ServiceBase, addDays, dateField, intField, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { BhpStore } from './store.js';
import {
  ACCIDENT_CATEGORIES,
  ACCIDENT_RETENTION_DAYS,
  ACCIDENT_SEVERITIES,
  BHP_AGENT_ID,
  BHP_RISK_INTENT,
  TRAINING_KINDS,
  TRAINING_VALIDITY_DAYS,
  type Accident,
  type EsgIndicator,
  type Pillar,
  type RiskAssessment,
  type RiskLevel,
  type Training,
} from './types.js';

export interface BhpServiceDeps extends BaseDeps {
  store: BhpStore;
}

const CODE_RE = /^[ESG]\d{1,2}$/;
const YEAR_RE = /^\d{4}$/;
const PILLAR_BY_PREFIX: Record<string, Pillar> = { E: 'environmental', S: 'social', G: 'governance' };

export const riskLevel = (score: number): RiskLevel => (score <= 6 ? 'low' : score <= 14 ? 'medium' : 'high');

/** BHP i ESG. Agent zglasza, rejestruje i proponuje; zamkniecie wypadku, zatwierdzenie oceny ryzyka i publikacja wskaznika ESG tylko czlowiek. */
export class BhpService extends ServiceBase {
  private readonly s: BhpStore;
  constructor(d: BhpServiceDeps) {
    super(d);
    this.s = d.store;
  }

  // ---- wypadki ----

  /** Zgloszenie zdarzenia (data nie z przyszlosci); idempotentnie po (osoba, dzien, kategoria). Audyt bez danych osobowych. */
  async reportAccident(input: { personRef: string; occurredOn: string; category: string; severity: string }, actor: MgmtActor): Promise<{ accident: Accident; created: boolean }> {
    const occurredOn = dateField(input.occurredOn, 'Data zdarzenia');
    if (occurredOn > this.today()) throw new MgmtError('INVALID', 'Data zdarzenia nie moze byc z przyszlosci.');
    const row: Accident = {
      id: this.id(),
      personRef: uuidField(input.personRef, 'Poszkodowany'),
      occurredOn,
      category: oneOf(ACCIDENT_CATEGORIES, input.category, 'Kategoria'),
      severity: oneOf(ACCIDENT_SEVERITIES, input.severity, 'Ciezkosc'),
      status: 'reported',
      retentionUntil: addDays(occurredOn, ACCIDENT_RETENTION_DAYS),
      closedBy: null,
      closedAt: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.accidents.insert(row, ['personRef', 'occurredOn', 'category']);
    if (res.created) await this.audit(actor, 'bhp.accident.reported', { accident_id: res.row.id, severity: row.severity });
    return { accident: res.row, created: res.created };
  }

  async startInvestigation(accidentId: string, actor: MgmtActor): Promise<Accident> {
    const a = await this.mustAccident(accidentId);
    if (a.status !== 'reported') throw new MgmtError('CONFLICT', 'Zdarzenie nie jest w statusie zgloszone.');
    const upd = await this.s.accidents.update(a.id, { status: 'investigating' }, { status: 'reported' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zdarzenie zmienione rownolegle.');
    await this.audit(actor, 'bhp.accident.investigating', { accident_id: a.id });
    return upd;
  }

  /** Zamkniecie postepowania: tylko czlowiek, po rozpoczeciu badania okolicznosci. */
  async closeAccident(accidentId: string, actor: MgmtActor): Promise<Accident> {
    this.requireHuman(actor, 'Zamkniecie postepowania powypadkowego');
    const a = await this.mustAccident(accidentId);
    if (a.status !== 'investigating') throw new MgmtError('CONFLICT', 'Postepowanie nie jest w toku.');
    const upd = await this.s.accidents.update(a.id, { status: 'closed', closedBy: actor.id, closedAt: this.nowIso() }, { status: 'investigating' });
    if (!upd) throw new MgmtError('CONFLICT', 'Zdarzenie zmienione rownolegle.');
    await this.audit(actor, 'bhp.accident.closed', { accident_id: a.id });
    return upd;
  }

  /** Zamkniete zdarzenia po terminie retencji RODO: kandydaci do usuniecia (usuwa czlowiek/zadanie retencji). */
  async purgeable(): Promise<Accident[]> {
    const today = this.today();
    return (await this.s.accidents.list()).filter((a) => a.status === 'closed' && a.retentionUntil < today);
  }

  // ---- szkolenia ----

  /** Rejestr ukonczonego szkolenia; waznosc z rodzaju; idempotentnie po (osoba, rodzaj, dzien). */
  async recordTraining(input: { personRef: string; kind: string; completedOn: string }, actor: MgmtActor): Promise<{ training: Training; created: boolean }> {
    const kind = oneOf(TRAINING_KINDS, input.kind, 'Rodzaj szkolenia');
    const completedOn = dateField(input.completedOn, 'Data ukonczenia');
    if (completedOn > this.today()) throw new MgmtError('INVALID', 'Data ukonczenia nie moze byc z przyszlosci.');
    const row: Training = { id: this.id(), personRef: uuidField(input.personRef, 'Pracownik'), kind, completedOn, validUntil: addDays(completedOn, TRAINING_VALIDITY_DAYS[kind]), createdAt: this.nowIso() };
    const res = await this.s.trainings.insert(row, ['personRef', 'kind', 'completedOn']);
    if (res.created) await this.audit(actor, 'bhp.training.recorded', { training_id: res.row.id, kind });
    return { training: res.row, created: res.created };
  }

  /**
   * Szkolenia wygasajace w ciagu `withinDays` lub juz wygasle, ale tylko najnowsze dla pary (osoba, rodzaj):
   * jesli pracownik odnowil szkolenie, starsze nie jest zgłaszane.
   */
  async expiringTrainings(withinDays: number): Promise<{ training: Training; expired: boolean }[]> {
    intField(withinDays, 'Horyzont', 0, 730);
    const limit = addDays(this.today(), withinDays);
    const latest = new Map<string, Training>();
    for (const t of await this.s.trainings.list()) {
      const k = `${t.personRef}|${t.kind}`;
      const cur = latest.get(k);
      if (!cur || t.completedOn > cur.completedOn) latest.set(k, t);
    }
    return [...latest.values()]
      .filter((t) => t.validUntil <= limit)
      .sort((a, b) => a.validUntil.localeCompare(b.validUntil))
      .map((t) => ({ training: t, expired: t.validUntil < this.today() }));
  }

  // ---- ocena ryzyka zawodowego ----

  /** Idempotentnie po (stanowisko, zagrozenie); poziom z iloczynu prawdopodobienstwa i nasilenia. */
  async assessRisk(input: { workplace: string; hazard: string; probability: number; severity: number }, actor: MgmtActor): Promise<{ assessment: RiskAssessment; created: boolean }> {
    const probability = intField(input.probability, 'Prawdopodobienstwo', 1, 5);
    const severity = intField(input.severity, 'Nasilenie', 1, 5);
    const score = probability * severity;
    const row: RiskAssessment = {
      id: this.id(),
      workplace: textField(input.workplace, 'Stanowisko'),
      hazard: textField(input.hazard, 'Zagrozenie'),
      probability,
      severity,
      score,
      level: riskLevel(score),
      status: 'draft',
      approvedBy: null,
      approvedAt: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.risks.insert(row, ['workplace', 'hazard']);
    if (res.created) await this.audit(actor, 'bhp.risk.assessed', { assessment_id: res.row.id, level: row.level });
    return { assessment: res.row, created: res.created };
  }

  /** Przeliczenie oceny roboczej (tylko szkic); zatwierdzona jest niezmienna. */
  async reassessRisk(id: string, input: { probability: number; severity: number }, actor: MgmtActor): Promise<RiskAssessment> {
    const r = await this.mustRisk(id);
    if (r.status !== 'draft') throw new MgmtError('CONFLICT', 'Ocena nie jest szkicem.');
    const probability = intField(input.probability, 'Prawdopodobienstwo', 1, 5);
    const severity = intField(input.severity, 'Nasilenie', 1, 5);
    const score = probability * severity;
    const upd = await this.s.risks.update(r.id, { probability, severity, score, level: riskLevel(score) }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Ocena zmieniona rownolegle.');
    await this.audit(actor, 'bhp.risk.reassessed', { assessment_id: r.id, level: upd.level });
    return upd;
  }

  /** Propozycja zatwierdzenia: pozycja w inboxie (intent.bhp.risk_approve), status "proposed". */
  async proposeRisk(id: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const r = await this.mustRisk(id);
    if (r.status !== 'draft') throw new MgmtError('CONFLICT', 'Ocena nie jest szkicem.');
    const upd = await this.s.risks.update(r.id, { status: 'proposed' }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Ocena zmieniona rownolegle.');
    const intentId = await this.propose(actor, BHP_AGENT_ID, BHP_RISK_INTENT, { assessment_id: r.id, level: r.level, score: r.score });
    await this.audit(actor, 'bhp.risk.proposed', { assessment_id: r.id, intent_id: intentId });
    return { intentId };
  }

  async decideRisk(id: string, approve: boolean, actor: MgmtActor): Promise<RiskAssessment> {
    this.requireHuman(actor, 'Zatwierdzenie oceny ryzyka zawodowego');
    const r = await this.mustRisk(id);
    if (r.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanej oceny.');
    const patch = approve ? { status: 'approved' as const, approvedBy: actor.id, approvedAt: this.nowIso() } : { status: 'draft' as const };
    const upd = await this.s.risks.update(r.id, patch, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Ocena zmieniona rownolegle.');
    await this.audit(actor, approve ? 'bhp.risk.approved' : 'bhp.risk.returned', { assessment_id: r.id });
    return upd;
  }

  // ---- ESG ----

  /** Wartosc wskaznika za rok; powtorzenie tej samej wartosci idempotentne, inna wartosc nadpisuje szkic. */
  async recordIndicator(input: { code: string; name: string; period: string; value: number }, actor: MgmtActor): Promise<{ indicator: EsgIndicator; created: boolean }> {
    if (typeof input.code !== 'string' || !CODE_RE.test(input.code)) throw new MgmtError('INVALID', 'Kod wskaznika: E, S lub G i numer.');
    if (typeof input.period !== 'string' || !YEAR_RE.test(input.period)) throw new MgmtError('INVALID', 'Okres: rok RRRR.');
    const pillar = PILLAR_BY_PREFIX[input.code.slice(0, 1)] as Pillar;
    const value = intField(input.value, 'Wartosc', 0, 1_000_000_000);
    const ex = (await this.s.esg.list({ code: input.code, period: input.period }))[0];
    if (ex) {
      if (ex.status === 'published') throw new MgmtError('CONFLICT', 'Wskaznik opublikowany jest niezmienny.');
      if (ex.value === value) return { indicator: ex, created: false };
      const upd = await this.s.esg.update(ex.id, { value }, { status: 'draft' });
      if (!upd) throw new MgmtError('CONFLICT', 'Wskaznik zmieniony rownolegle.');
      await this.audit(actor, 'esg.indicator.updated', { indicator_id: ex.id });
      return { indicator: upd, created: false };
    }
    const res = await this.s.esg.insert(
      { id: this.id(), code: input.code, pillar, name: textField(input.name, 'Nazwa wskaznika'), period: input.period, value, status: 'draft', publishedBy: null, publishedAt: null, createdAt: this.nowIso() },
      ['code', 'period'],
    );
    if (res.created) await this.audit(actor, 'esg.indicator.recorded', { indicator_id: res.row.id, code: input.code });
    return { indicator: res.row, created: res.created };
  }

  /** Publikacja wskaznika: tylko czlowiek, raz. */
  async publishIndicator(id: string, actor: MgmtActor): Promise<EsgIndicator> {
    this.requireHuman(actor, 'Publikacja wskaznika ESG');
    const i = await this.s.esg.get(uuidField(id, 'Wskaznik'));
    if (!i) throw new MgmtError('NOT_FOUND', 'Nie znaleziono wskaznika.');
    if (i.status !== 'draft') throw new MgmtError('CONFLICT', 'Wskaznik juz opublikowany.');
    const upd = await this.s.esg.update(i.id, { status: 'published', publishedBy: actor.id, publishedAt: this.nowIso() }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Wskaznik zmieniony rownolegle.');
    await this.audit(actor, 'esg.indicator.published', { indicator_id: i.id });
    return upd;
  }

  private async mustAccident(id: string): Promise<Accident> {
    const v = await this.s.accidents.get(uuidField(id, 'Zdarzenie'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono zdarzenia.');
    return v;
  }
  private async mustRisk(id: string): Promise<RiskAssessment> {
    const v = await this.s.risks.get(uuidField(id, 'Ocena ryzyka'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono oceny ryzyka.');
    return v;
  }
}
