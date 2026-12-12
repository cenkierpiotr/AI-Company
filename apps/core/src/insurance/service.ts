import { DAY_MS, MgmtError, ServiceBase, dateField, oneOf, textField, uuidField, type BaseDeps, type MgmtActor } from '../mgmt-kit/index.js';
import type { InsuranceStore } from './store.js';
import { CLAIM_CATEGORIES, FakeInsurerGateway, INSURANCE_AGENT_ID, INSURANCE_CLAIM_INTENT, INSURANCE_RENEWAL_INTENT, POLICY_KINDS, type Claim, type InsPolicy, type InsurerGateway, type Renewal } from './types.js';

export interface InsuranceServiceDeps extends BaseDeps {
  store: InsuranceStore;
  gateway?: InsurerGateway;
}

const NUMBER_RE = /^[A-Z0-9][A-Z0-9/-]{2,39}$/;

/**
 * Ubezpieczenia: polisy, szkody (tryb draft, ADR-0023) i odnowienia. Agent rejestruje, pilnuje terminow, szkicuje
 * zgloszenia i proponuje; wyslanie szkody, rozstrzygniecie, anulowanie polisy i decyzja o odnowieniu tylko czlowiek.
 */
export class InsuranceService extends ServiceBase {
  private readonly s: InsuranceStore;
  private readonly gateway: InsurerGateway;
  constructor(d: InsuranceServiceDeps) {
    super(d);
    this.s = d.store;
    this.gateway = d.gateway ?? new FakeInsurerGateway();
  }

  /** Idempotentnie po numerze polisy. */
  async registerPolicy(input: { number: string; kind: string; insurer: string; startOn: string; endOn: string; ownerRef: string }, actor: MgmtActor): Promise<{ policy: InsPolicy; created: boolean }> {
    if (typeof input.number !== 'string' || !NUMBER_RE.test(input.number)) throw new MgmtError('INVALID', 'Numer polisy: A-Z, 0-9, / i - (3-40 znakow).');
    const startOn = dateField(input.startOn, 'Poczatek');
    const endOn = dateField(input.endOn, 'Koniec');
    if (endOn <= startOn) throw new MgmtError('INVALID', 'Koniec polisy musi byc po poczatku.');
    const row: InsPolicy = { id: this.id(), number: input.number, kind: oneOf(POLICY_KINDS, input.kind, 'Rodzaj polisy'), insurer: textField(input.insurer, 'Ubezpieczyciel'), startOn, endOn, ownerRef: uuidField(input.ownerRef, 'Wlasciciel'), status: 'active', cancelledBy: null, cancelledAt: null, createdAt: this.nowIso() };
    const res = await this.s.policies.insert(row, ['number']);
    if (res.created) await this.audit(actor, 'insurance.policy.registered', { policy_id: res.row.id, kind: row.kind });
    return { policy: res.row, created: res.created };
  }

  /** Anulowanie polisy: tylko czlowiek. */
  async cancelPolicy(policyId: string, actor: MgmtActor): Promise<InsPolicy> {
    this.requireHuman(actor, 'Anulowanie polisy');
    const p = await this.mustPolicy(policyId);
    if (p.status !== 'active') throw new MgmtError('CONFLICT', 'Polisa juz anulowana.');
    const upd = await this.s.policies.update(p.id, { status: 'cancelled', cancelledBy: actor.id, cancelledAt: this.nowIso() }, { status: 'active' });
    if (!upd) throw new MgmtError('CONFLICT', 'Polisa zmieniona rownolegle.');
    await this.audit(actor, 'insurance.policy.cancelled', { policy_id: p.id });
    return upd;
  }

  /** Polisy aktywne konczace sie w ciagu N dni (domyslnie 60), od najblizszej. */
  async expiringPolicies(withinDays = 60): Promise<Array<{ policy: InsPolicy; daysLeft: number }>> {
    const today = Date.parse(`${this.today()}T00:00:00Z`);
    return (await this.s.policies.list({ status: 'active' }))
      .map((policy) => ({ policy, daysLeft: Math.round((Date.parse(`${policy.endOn}T00:00:00Z`) - today) / DAY_MS) }))
      .filter((x) => x.daysLeft >= 0 && x.daysLeft <= withinDays)
      .sort((a, b) => a.daysLeft - b.daysLeft);
  }

  /** Szkic szkody: data zdarzenia w okresie polisy, polisa aktywna. Idempotentnie po (polisa, dzien, kategoria). */
  async draftClaim(input: { policyId: string; occurredOn: string; category: string }, actor: MgmtActor): Promise<{ claim: Claim; created: boolean }> {
    const p = await this.mustPolicy(input.policyId);
    if (p.status !== 'active') throw new MgmtError('CONFLICT', 'Polisa anulowana.');
    const occurredOn = dateField(input.occurredOn, 'Data zdarzenia');
    if (occurredOn < p.startOn || occurredOn > p.endOn) throw new MgmtError('INVALID', 'Zdarzenie poza okresem polisy.');
    if (occurredOn > this.today()) throw new MgmtError('INVALID', 'Data zdarzenia w przyszlosci.');
    const row: Claim = { id: this.id(), policyId: p.id, occurredOn, category: oneOf(CLAIM_CATEGORIES, input.category, 'Kategoria szkody'), status: 'draft', submittedBy: null, submittedAt: null, resolvedBy: null, resolvedOn: null, createdAt: this.nowIso() };
    const res = await this.s.claims.insert(row, ['policyId', 'occurredOn', 'category']);
    if (res.created) await this.audit(actor, 'insurance.claim.drafted', { claim_id: res.row.id, policy_id: p.id });
    return { claim: res.row, created: res.created };
  }

  /** Propozycja zgloszenia do ubezpieczyciela: tylko pozycja w inboxie (intent.insurance.claim_submit). */
  async proposeClaim(claimId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const c = await this.mustClaim(claimId);
    if (c.status !== 'draft') throw new MgmtError('CONFLICT', 'Szkoda nie jest szkicem.');
    const upd = await this.s.claims.update(c.id, { status: 'proposed' }, { status: 'draft' });
    if (!upd) throw new MgmtError('CONFLICT', 'Szkoda zmieniona rownolegle.');
    const intentId = await this.propose(actor, INSURANCE_AGENT_ID, INSURANCE_CLAIM_INTENT, { claim_id: c.id, policy_id: c.policyId, category: c.category });
    await this.audit(actor, 'insurance.claim.proposed', { claim_id: c.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka: zatwierdzenie wysyla zgloszenie przez port (fake domyslnie); odrzucenie wraca do szkicu. */
  async decideClaim(claimId: string, approve: boolean, actor: MgmtActor): Promise<{ claim: Claim; reference?: string }> {
    this.requireHuman(actor, 'Wyslanie szkody');
    const c = await this.mustClaim(claimId);
    if (c.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanej szkody.');
    if (!approve) {
      const back = await this.s.claims.update(c.id, { status: 'draft' }, { status: 'proposed' });
      if (!back) throw new MgmtError('CONFLICT', 'Szkoda zmieniona rownolegle.');
      await this.audit(actor, 'insurance.claim.returned', { claim_id: c.id });
      return { claim: back };
    }
    const p = await this.mustPolicy(c.policyId);
    const upd = await this.s.claims.update(c.id, { status: 'submitted', submittedBy: actor.id, submittedAt: this.nowIso() }, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Szkoda zmieniona rownolegle.');
    const sent = await this.gateway.submitClaim({ claimId: c.id, policyNumber: p.number, occurredOn: c.occurredOn, category: c.category });
    await this.audit(actor, 'insurance.claim.submitted', { claim_id: c.id });
    return { claim: upd, reference: sent.reference };
  }

  /** Rozstrzygniecie wyslanej szkody (wyplata albo odmowa): tylko czlowiek. */
  async resolveClaim(claimId: string, outcome: string, actor: MgmtActor): Promise<Claim> {
    this.requireHuman(actor, 'Rozstrzygniecie szkody');
    const status = oneOf(['settled', 'rejected'] as const, outcome, 'Wynik');
    const c = await this.mustClaim(claimId);
    if (c.status !== 'submitted') throw new MgmtError('CONFLICT', 'Szkoda nie jest wyslana.');
    const upd = await this.s.claims.update(c.id, { status, resolvedBy: actor.id, resolvedOn: this.today() }, { status: 'submitted' });
    if (!upd) throw new MgmtError('CONFLICT', 'Szkoda zmieniona rownolegle.');
    await this.audit(actor, 'insurance.claim.resolved', { claim_id: c.id, outcome: status });
    return upd;
  }

  /** Planowanie odnowienia: termin = dzien konca polisy; idempotentnie po (polisa, termin). */
  async planRenewal(policyId: string, actor: MgmtActor): Promise<{ renewal: Renewal; created: boolean }> {
    const p = await this.mustPolicy(policyId);
    if (p.status !== 'active') throw new MgmtError('CONFLICT', 'Polisa anulowana.');
    const res = await this.s.renewals.insert({ id: this.id(), policyId: p.id, renewalOn: p.endOn, status: 'planned', decision: null, decidedBy: null, decidedAt: null, createdAt: this.nowIso() }, ['policyId', 'renewalOn']);
    if (res.created) await this.audit(actor, 'insurance.renewal.planned', { renewal_id: res.row.id, policy_id: p.id });
    return { renewal: res.row, created: res.created };
  }

  /** Propozycja decyzji o odnowieniu: tylko pozycja w inboxie (intent.insurance.renewal_decide). */
  async proposeRenewal(renewalId: string, actor: MgmtActor): Promise<{ intentId: string }> {
    const r = await this.mustRenewal(renewalId);
    if (r.status !== 'planned') throw new MgmtError('CONFLICT', 'Odnowienie nie jest zaplanowane.');
    const upd = await this.s.renewals.update(r.id, { status: 'proposed' }, { status: 'planned' });
    if (!upd) throw new MgmtError('CONFLICT', 'Odnowienie zmienione rownolegle.');
    const intentId = await this.propose(actor, INSURANCE_AGENT_ID, INSURANCE_RENEWAL_INTENT, { renewal_id: r.id, policy_id: r.policyId, renewal_on: r.renewalOn });
    await this.audit(actor, 'insurance.renewal.proposed', { renewal_id: r.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja o odnowieniu: tylko czlowiek. */
  async decideRenewal(renewalId: string, decision: string, actor: MgmtActor): Promise<Renewal> {
    this.requireHuman(actor, 'Decyzja o odnowieniu');
    const d = oneOf(['renew', 'not_renew'] as const, decision, 'Decyzja');
    const r = await this.mustRenewal(renewalId);
    if (r.status !== 'proposed') throw new MgmtError('CONFLICT', 'Brak zaproponowanego odnowienia.');
    const upd = await this.s.renewals.update(r.id, { status: 'decided', decision: d, decidedBy: actor.id, decidedAt: this.nowIso() }, { status: 'proposed' });
    if (!upd) throw new MgmtError('CONFLICT', 'Odnowienie zmienione rownolegle.');
    await this.audit(actor, 'insurance.renewal.decided', { renewal_id: r.id, decision: d });
    return upd;
  }

  private async mustPolicy(id: string): Promise<InsPolicy> {
    const v = await this.s.policies.get(uuidField(id, 'Polisa'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono polisy.');
    return v;
  }
  private async mustClaim(id: string): Promise<Claim> {
    const v = await this.s.claims.get(uuidField(id, 'Szkoda'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono szkody.');
    return v;
  }
  private async mustRenewal(id: string): Promise<Renewal> {
    const v = await this.s.renewals.get(uuidField(id, 'Odnowienie'));
    if (!v) throw new MgmtError('NOT_FOUND', 'Nie znaleziono odnowienia.');
    return v;
  }
}
