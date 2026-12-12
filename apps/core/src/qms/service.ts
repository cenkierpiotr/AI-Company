import { MgmtError, ServiceBase, dateField, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { QmsStore } from './store.js';
import { CAPA_KINDS, NC_KINDS, QMS_AGENT_ID, QMS_REVIEW_INTENT, SEVERITIES, type CapaAction, type Nonconformity, type QmsReview } from './types.js';

export interface QmsServiceDeps extends BaseDeps {
  store: QmsStore;
}

const PERIOD_RE = /^\d{4}-H[12]$/;

/** QMS: niezgodnosci, CAPA, przeglad zarzadzania. Agent zglasza i planuje; zamkniecie, weryfikacja skutecznosci i zatwierdzenie przegladu tylko czlowiek. */
export class QmsService extends ServiceBase {
  private readonly s: QmsStore;
  constructor(d: QmsServiceDeps) {
    super(d);
    this.s = d.store;
  }

  /** Idempotentnie po (rodzaj, tytul). */
  async reportNc(input: { kind: string; title: string; severity: string; ownerRef: string }, actor: MgmtActor): Promise<{ nc: Nonconformity; created: boolean }> {
    const row: Nonconformity = {
      id: this.id(),
      kind: oneOf(NC_KINDS, input.kind, 'Rodzaj niezgodnosci'),
      title: textField(input.title, 'Tytul niezgodnosci'),
      severity: oneOf(SEVERITIES, input.severity, 'Waznosc'),
      ownerRef: uuidField(input.ownerRef, 'Wlasciciel'),
      status: 'open',
      closedBy: null,
      closedAt: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.ncs.insert(row, ['kind', 'title']);
    if (res.created) await this.audit(actor, 'qms.nc.reported', { nc_id: res.row.id, severity: row.severity });
    return { nc: res.row, created: res.created };
  }

  /** Dodanie dzialania CAPA; termin nie w przeszlosci; niezgodnosc musi byc otwarta. */
  async addCapa(input: { ncId: string; kind: string; title: string; ownerRef: string; dueOn: string }, actor: MgmtActor): Promise<{ capa: CapaAction; created: boolean }> {
    const nc = await this.mustNc(input.ncId);
    if (nc.status === 'closed') throw new MgmtError('CONFLICT', 'Niezgodnosc zamknieta.');
    const dueOn = dateField(input.dueOn, 'Termin');
    if (dueOn < this.today()) throw new MgmtError('INVALID', 'Termin nie moze byc w przeszlosci.');
    const row: CapaAction = {
      id: this.id(),
      ncId: nc.id,
      kind: oneOf(CAPA_KINDS, input.kind, 'Rodzaj dzialania'),
      title: textField(input.title, 'Tytul dzialania'),
      ownerRef: uuidField(input.ownerRef, 'Wlasciciel'),
      dueOn,
      status: 'planned',
      verifiedBy: null,
      verifiedOn: null,
      createdAt: this.nowIso(),
    };
    const res = await this.s.capas.insert(row, ['ncId', 'kind', 'title']);
    if (res.created) {
      if (nc.status === 'open') await this.s.ncs.update(nc.id, { status: 'analysis' }, { status: 'open' });
      await this.audit(actor, 'qms.capa.added', { capa_id: res.row.id, nc_id: nc.id });
    }
    return { capa: res.row, created: res.created };
  }

  /** Postep wykonania (planned, in_progress, done) moze zglosic agent; tylko do przodu. */
  async advanceCapa(capaId: string, to: string, actor: MgmtActor): Promise<CapaAction> {
    const next = oneOf(['in_progress', 'done'] as const, to, 'Status dzialania');
    const c = await this.mustCapa(capaId);
    const order = ['planned', 'in_progress', 'done'];
    if (c.status === 'verified' || order.indexOf(next) <= order.indexOf(c.status)) throw new MgmtError('CONFLICT', 'Niedozwolone przejscie statusu.');
    const upd = await this.s.capas.update(c.id, { status: next }, { status: c.status });
    if (!upd) throw new MgmtError('CONFLICT', 'Dzialanie zmienione rownolegle.');
    await this.audit(actor, 'qms.capa.advanced', { capa_id: c.id, status: next });
    return upd;
  }

  /** Weryfikacja skutecznosci: tylko czlowiek, tylko dla wykonanego dzialania. */
  async verifyCapa(capaId: string, actor: MgmtActor): Promise<CapaAction> {
    this.requireHuman(actor, 'Weryfikacja skutecznosci CAPA');
    const c = await this.mustCapa(capaId);
    if (c.status !== 'done') throw new MgmtError('CONFLICT', 'Dzialanie nie jest wykonane lub juz zweryfikowane.');
    const upd = await this.s.capas.update(c.id, { status: 'verified', verifiedBy: actor.id, verifiedOn: this.today() }, { status: 'done' });
    if (!upd) throw new MgmtError('CONFLICT', 'Dzialanie zmienione rownolegle.');
    await this.audit(actor, 'qms.capa.verified', { capa_id: c.id });
    return upd;
  }

  /** Zamkniecie niezgodnosci: tylko czlowiek; wymaga co najmniej jednego dzialania i wszystkich zweryfikowanych. */
  async closeNc(ncId: string, actor: MgmtActor): Promise<Nonconformity> {
    this.requireHuman(actor, 'Zamkniecie niezgodnosci');
    const nc = await this.mustNc(ncId);
    if (nc.status === 'closed') throw new MgmtError('CONFLICT', 'Niezgodnosc juz zamknieta.');
    const capas = await this.s.capas.list({ ncId: nc.id });
    if (capas.length < 1) throw new MgmtError('CONFLICT', 'Brak dzialan CAPA.');
    if (capas.some((c) => c.status !== 'verified')) throw new MgmtError('CONFLICT', 'Sa niezweryfikowane dzialania CAPA.');
    const upd = await this.s.ncs.update(nc.id, { status: 'closed', closedBy: actor.id, closedAt: this.nowIso() }, { status: nc.status });
    if (!upd) throw new MgmtError('CONFLICT', 'Niezgodnosc zmieniona rownolegle.');
    await this.audit(actor, 'qms.nc.closed', { nc_id: nc.id });
    return upd;
  }

  /** Dzialania po terminie (nie zweryfikowane, termin przed dzisiaj), od najstarszych. */
  async overdueCapas(): Promise<CapaAction[]> {
    const today = this.today();
    return (await this.s.capas.list()).filter((c) => c.status !== 'verified' && c.dueOn < today).sort((a, b) => a.dueOn.localeCompare(b.dueOn));
  }

  // ---- przeglad zarzadzania ----

  /** Jeden przeglad na okres; idempotentnie. */
  async createReview(period: string, actor: MgmtActor): Promise<{ review: QmsReview; created: boolean }> {
    if (!PERIOD_RE.test(period)) throw new MgmtError('INVALID', 'Okres: RRRR-H1 lub RRRR-H2.');
    const row: QmsReview = { id: this.id(), period, status: 'draft', openNcCount: 0, openCapaCount: 0, approvedBy: null, approvedAt: null, createdAt: this.nowIso() };
    const res = await this.s.reviews.insert(row, ['period']);
    if (res.created) await this.audit(actor, 'qms.review.created', { review_id: res.row.id, period });
    return { review: res.row, created: res.created };
  }

  /** Propozycja zatwierdzenia: migawka licznikow i pozycja w inboxie (intent.qms.review_approve). */
  async proposeReview(reviewId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const r = await this.mustReview(reviewId);
    if (r.status !== 'draft') throw new MgmtError('CONFLICT', 'Przeglad nie jest wersja robocza.');
    const openNc = (await this.s.ncs.list()).filter((n) => n.status !== 'closed').length;
    const openCapa = (await this.s.capas.list()).filter((c) => c.status !== 'verified').length;
    const upd = await this.s.reviews.update(r.id, { status: 'proposed', openNcCount: openNc, openCapaCount: openCapa }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Przeglad zmieniony rownolegle.');
    const intentId = await this.propose(actor, QMS_AGENT_ID, QMS_REVIEW_INTENT, { review_id: r.id, period: r.period, open_nc: openNc, open_capa: openCapa });
    await this.audit(actor, 'qms.review.proposed', { review_id: r.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: zatwierdzenie albo zwrot do wersji roboczej. */
  async decideReview(reviewId: string, approve: boolean, actor: MgmtActor): Promise<QmsReview> {
    this.requireHuman(actor, 'Zatwierdzenie przegladu zarzadzania');
    const r = await this.mustReview(reviewId);
    if (r.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanego przegladu.');
    const patch = approve ? { status: 'approved' as const, approvedBy: actor.id, approvedAt: this.nowIso() } : { status: 'draft' as const };
    const upd = await this.s.reviews.update(r.id, patch, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Przeglad zmieniony rownolegle.');
    await this.audit(actor, approve ? 'qms.review.approved' : 'qms.review.returned', { review_id: r.id });
    return upd;
  }

  private async mustNc(id: string): Promise<Nonconformity> {
    const v = await this.s.ncs.get(uuidField(id, 'Niezgodnosc'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono niezgodnosci.');
    return v;
  }
  private async mustCapa(id: string): Promise<CapaAction> {
    const v = await this.s.capas.get(uuidField(id, 'Dzialanie'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono dzialania.');
    return v;
  }
  private async mustReview(id: string): Promise<QmsReview> {
    const v = await this.s.reviews.get(uuidField(id, 'Przeglad'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono przegladu.');
    return v;
  }
}
