import { randomUUID } from 'node:crypto';
import {
  GoldenChangeProposalInputSchema,
  applyApprovedChange,
  checkChangeDecision,
  type AuditSink,
  type ChangeDecider,
  type Clock,
  type ErrorCode,
  type GoldenChangeProposal,
  type GoldenChangeProposalInput,
  type GoldenChangeStatus,
  type GoldenRule,
} from '@acos/contracts';
import type { GoldenChangeStore } from './store.js';

// OIC-T12: przepływ zmiany złotej reguły. Propozycja może pochodzić od agenta lub człowieka, ale zatwierdza ją
// wyłącznie człowiek (approver/compliance/admin), nigdy autor. Zatwierdzenie tworzy nową wersję z terminem przeglądu.
export class GoldenChangeError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    readonly reason?: string,
  ) {
    super(message);
  }
}

export interface ProposerIdentity {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface DecisionInput {
  decision: 'approve' | 'reject';
  // Wymagany przy approve: termin następnego przeglądu (RRRR-MM-DD).
  reviewDueAt?: string;
  note?: string;
}

export interface GoldenChangeServiceDeps {
  store: GoldenChangeStore;
  audit: AuditSink;
  clock: Clock;
  // Katalog bazowy (wersja z repozytorium); zatwierdzone zmiany nadpisują reguły wg id.
  baseCatalog: readonly GoldenRule[];
}

const DENIAL_MESSAGE: Record<string, string> = {
  not_human: 'Decyzję o zmianie złotej reguły podejmuje wyłącznie człowiek.',
  role: 'Wymagana rola approver, compliance lub admin.',
  self_approval: 'Autor propozycji nie może jej zatwierdzić ani odrzucić.',
  compliance_required: 'Reguła regulowana wymaga decyzji roli compliance.',
  stale_base: 'Reguła zmieniła się od czasu propozycji; złóż propozycję na aktualnej wersji.',
  not_pending: 'Propozycja została już rozstrzygnięta.',
};

export class GoldenChangeService {
  private effective: GoldenRule[];

  constructor(private readonly deps: GoldenChangeServiceDeps) {
    this.effective = [...deps.baseCatalog];
  }

  // Synchroniczny provider dla PolicyEngine (`goldenRules`): aktualny cache efektywnego katalogu.
  readonly effectiveRules = (): readonly GoldenRule[] => this.effective;

  // Odświeża cache z magazynu (start procesu i po każdej decyzji).
  async refresh(): Promise<void> {
    const overrides = new Map((await this.deps.store.latestVersions()).map((r) => [r.id, r]));
    this.effective = this.deps.baseCatalog.map((r) => {
      const o = overrides.get(r.id);
      return o && o.version > r.version ? o : r;
    });
  }

  private ruleById(id: string): GoldenRule | undefined {
    return this.effective.find((r) => r.id === id);
  }

  private today(): string {
    return this.deps.clock.now().toISOString().slice(0, 10);
  }

  async propose(who: ProposerIdentity, raw: unknown, idempotencyKey?: string): Promise<{ proposal: GoldenChangeProposal; created: boolean }> {
    if (who.kind === 'system') throw new GoldenChangeError('FORBIDDEN', 'Propozycję zmiany składa agent lub człowiek.');
    const parsed = GoldenChangeProposalInputSchema.safeParse(raw);
    if (!parsed.success) throw new GoldenChangeError('VALIDATION_FAILED', parsed.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; '));
    const input: GoldenChangeProposalInput = parsed.data;
    const rule = this.ruleById(input.ruleId);
    if (!rule) throw new GoldenChangeError('NOT_FOUND', `Nie ma reguły ${input.ruleId}.`);
    if (input.baseVersion !== rule.version) {
      throw new GoldenChangeError('CONFLICT', `Aktualna wersja reguły to ${rule.version}, propozycja dotyczy ${input.baseVersion}.`, 'stale_base');
    }
    const proposal: GoldenChangeProposal = {
      id: randomUUID(),
      ruleId: input.ruleId,
      baseVersion: input.baseVersion,
      proposedBy: `${who.kind}:${who.id}`,
      patch: input.patch,
      reason: input.reason,
      status: 'pending',
      createdAt: this.deps.clock.now().toISOString(),
    };
    const res = await this.deps.store.insert(proposal, idempotencyKey);
    if (res.created) {
      await this.deps.audit.append({
        actor: { kind: who.kind, id: who.id },
        action: 'golden.change.proposed',
        meta: { change_id: proposal.id, rule: proposal.ruleId, rule_version: proposal.baseVersion },
        payload: { patch: proposal.patch, reason: proposal.reason },
      });
    } else if (res.proposal.ruleId !== proposal.ruleId || JSON.stringify(res.proposal.patch) !== JSON.stringify(proposal.patch)) {
      throw new GoldenChangeError('IDEMPOTENCY_CONFLICT', 'Ten Idempotency-Key był użyty z inną treścią propozycji.');
    }
    return res;
  }

  list(status?: GoldenChangeStatus): Promise<GoldenChangeProposal[]> {
    return this.deps.store.list(status);
  }

  get(id: string): Promise<GoldenChangeProposal | undefined> {
    return this.deps.store.get(id);
  }

  async decide(decider: ChangeDecider, id: string, input: DecisionInput): Promise<GoldenChangeProposal> {
    const proposal = await this.deps.store.get(id);
    if (!proposal) throw new GoldenChangeError('NOT_FOUND', 'Nie ma takiej propozycji zmiany.');
    const rule = this.ruleById(proposal.ruleId);
    if (!rule) throw new GoldenChangeError('NOT_FOUND', `Nie ma reguły ${proposal.ruleId}.`);
    const decidedAt = this.deps.clock.now().toISOString();
    const decidedBy = `human:${decider.id}`;
    const note = input.note?.slice(0, 500);

    if (input.decision === 'reject') {
      // Odrzucenie podlega tym samym zasadom tożsamości (człowiek, rola, nie autor), ale nie wymaga aktualnej wersji.
      const check = checkChangeDecision({ proposal, rule: { ...rule, version: proposal.baseVersion }, decider });
      if (!check.ok) throw new GoldenChangeError(check.reason === 'not_pending' ? 'CONFLICT' : 'FORBIDDEN', DENIAL_MESSAGE[check.reason] ?? 'Decyzja niedozwolona.', check.reason);
      const ok = await this.deps.store.decide({ id, status: 'rejected', decidedBy, decidedAt, ...(note ? { decisionNote: note } : {}) });
      if (!ok) throw new GoldenChangeError('CONFLICT', DENIAL_MESSAGE['not_pending']!, 'not_pending');
      await this.auditDecision(decider, proposal, 'rejected', rule.version);
      return (await this.deps.store.get(id))!;
    }

    const check = checkChangeDecision({ proposal, rule, decider });
    if (!check.ok) {
      const code: ErrorCode = check.reason === 'stale_base' || check.reason === 'not_pending' ? 'CONFLICT' : 'FORBIDDEN';
      throw new GoldenChangeError(code, DENIAL_MESSAGE[check.reason] ?? 'Decyzja niedozwolona.', check.reason);
    }
    if (!input.reviewDueAt) throw new GoldenChangeError('VALIDATION_FAILED', 'reviewDueAt: termin przeglądu jest wymagany przy zatwierdzeniu.');
    let next: GoldenRule;
    try {
      next = applyApprovedChange({ rule, proposal, decider, reviewDueAt: input.reviewDueAt, today: this.today() });
    } catch (e) {
      throw new GoldenChangeError('VALIDATION_FAILED', e instanceof Error ? e.message : 'Niepoprawna zmiana reguły.');
    }
    const ok = await this.deps.store.decide({ id, status: 'approved', decidedBy, decidedAt, ...(note ? { decisionNote: note } : {}), approved: { rule: next } });
    if (!ok) throw new GoldenChangeError('CONFLICT', DENIAL_MESSAGE['not_pending']!, 'not_pending');
    await this.refresh();
    await this.auditDecision(decider, proposal, 'approved', next.version);
    return (await this.deps.store.get(id))!;
  }

  private async auditDecision(decider: ChangeDecider, p: GoldenChangeProposal, decision: 'approved' | 'rejected', version: number): Promise<void> {
    await this.deps.audit.append({
      actor: { kind: 'human', id: decider.id },
      action: 'golden.change.decided',
      meta: { change_id: p.id, rule: p.ruleId, decision, rule_version: version, subject_id: p.proposedBy.replace(/^[a-z]+:/, '') },
    });
  }
}
