import { checkPublishAllowed, EVT_TASK_STEP, intentSubject, type TaintLevel } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { assignZone } from '../inbox/zones.js';
import type { ProcessDefinition, ProcessStore } from '../process/engine.js';
import { hashNip } from './counterparty-store.js';
import type { InvoiceRecord } from './ingest/repo.js';
import { match3way, type MatchInput, type MatchOutcome, type TolerancesConfig } from './match3way.js';
import type { MatchStore } from './match-store.js';
import { checkVendor, type VendorCheckDeps } from './vendor-check.js';

// M3-T11: orkiestracja procesu P2P. Agenci tylko proponuja (L1), jedyna decyzja czlowieka to zatwierdzenie
// szkicu platnosci. Brak realnych integracji: szkic idzie przez PaymentDraftPort (T08 dostarcza Pg).

export interface PaymentDraftPort {
  /** Idempotentne po invoiceId: powtorka zwraca ten sam szkic. */
  propose(input: { invoiceId: string; amountMinor: number; currency: string; splitPayment: boolean }): Promise<{ id: string; created: boolean }>;
}

export class InMemoryPaymentDraftPort implements PaymentDraftPort {
  readonly drafts = new Map<string, { id: string; invoiceId: string; amountMinor: number; currency: string; splitPayment: boolean }>();
  async propose(i: { invoiceId: string; amountMinor: number; currency: string; splitPayment: boolean }) {
    const ex = this.drafts.get(i.invoiceId);
    if (ex) return { id: ex.id, created: false };
    const id = `draft-${this.drafts.size + 1}`;
    this.drafts.set(i.invoiceId, { id, ...i });
    return { id, created: true };
  }
}

/** Publikacja zdarzen krokow w imieniu agenta (po walidacji tematu). */
export interface StepPublisher {
  publish(subject: string, payload: Record<string, unknown>): Promise<void>;
}
export class RecordingStepPublisher implements StepPublisher {
  readonly published: { subject: string; payload: Record<string, unknown> }[] = [];
  async publish(subject: string, payload: Record<string, unknown>): Promise<void> {
    this.published.push({ subject, payload });
  }
}

/** Trwaly rejestr wykonanych krokow (restart/redelivery nie dubluje i nie gubi). */
export interface RunLedger {
  has(key: string): Promise<boolean>;
  add(key: string): Promise<void>;
}
export class InMemoryRunLedger implements RunLedger {
  private readonly keys = new Set<string>();
  async has(key: string): Promise<boolean> {
    return this.keys.has(key);
  }
  async add(key: string): Promise<void> {
    this.keys.add(key);
  }
}

export interface P2pOrchestratorDeps {
  definition: ProcessDefinition;
  processStore: ProcessStore;
  ledger: RunLedger;
  publisher: StepPublisher;
  inbox: InboxSink;
  vendor: VendorCheckDeps;
  matchStore: MatchStore;
  tolerances: TolerancesConfig;
  drafts: PaymentDraftPort;
  /** Wejscie dopasowania (zamowienie i przyjecia) dla faktury; infrastruktura dostarcza ERP/read model. */
  loadMatchInput(rec: InvoiceRecord): Promise<MatchInput>;
  /** Konto kontrahenta z dokumentu (NRB); brak = null. */
  accountOf(rec: InvoiceRecord): string | null;
}

export type P2pRunStatus = 'draft_proposed' | 'needs_attention' | 'blocked' | 'duplicate';
export interface P2pRunResult {
  status: P2pRunStatus;
  reasons: string[];
  zone: string | null;
  draftId: string | null;
}

export class AgentPublishDenied extends Error {}

export class P2pOrchestrator {
  constructor(private readonly d: P2pOrchestratorDeps) {}

  /** Publikacja agenta: tylko intent.* i evt.task.step; cmd.* odrzucone (fail closed). */
  async agentPublish(subject: string, payload: Record<string, unknown>): Promise<void> {
    const c = checkPublishAllowed('agent', subject);
    if (!c.ok) throw new AgentPublishDenied(c.reason);
    await this.d.publisher.publish(subject, payload);
  }

  private async step(rec: InvoiceRecord, step: string, agent: string, extra: Record<string, unknown> = {}): Promise<void> {
    await this.agentPublish(EVT_TASK_STEP, { invoiceId: rec.id, step, agent, ...extra });
  }

  private async enqueueOnce(key: string, item: Parameters<InboxSink['enqueue']>[0]): Promise<void> {
    if (await this.d.ledger.has(`inbox:${key}`)) return;
    await this.d.inbox.enqueue(item);
    await this.d.ledger.add(`inbox:${key}`);
  }

  async run(rec: InvoiceRecord, eventId: string, correlationId: string): Promise<P2pRunResult> {
    const doneKey = `done:${rec.id}`;
    const started = await this.d.processStore.start({
      eventId,
      correlationId,
      definition: this.d.definition,
      tasks: this.d.definition.dsl.steps.map((s) => ({
        agentId: s.agent_id,
        type: s.task_type,
        taint: rec.taint,
        availableAt: new Date(0),
        payload: { invoiceId: rec.id },
      })),
    });
    // Redelivery po zakonczeniu: nic nie robimy. Po awarii w trakcie (brak znacznika done): wznawiamy.
    if (started === 'duplicate' && (await this.d.ledger.has(doneKey))) {
      return { status: 'duplicate', reasons: [], zone: null, draftId: null };
    }

    await this.step(rec, 'ingest', 'p2p-ingest');

    const inv = rec.invoice;
    await this.step(rec, 'verify_counterparty', 'p2p-verifier');
    const check = await checkVendor(
      {
        nip: inv.nip ?? '',
        countryCode: 'PL',
        ...(this.d.accountOf(rec) ? { account: this.d.accountOf(rec) as string } : {}),
        grossMinor: inv.grossMinor,
        currency: inv.currency,
        gtu: [],
        paymentDate: inv.dueDate ?? inv.issueDate ?? '1970-01-01',
      },
      this.d.vendor,
    );
    if (check.status !== 'ok') {
      return this.finishAttention(rec, doneKey, check.status === 'blocked' ? 'blocked' : 'needs_attention', check.reasons);
    }

    await this.step(rec, 'match', 'p2p-matcher');
    const outcome: MatchOutcome = match3way(await this.d.loadMatchInput(rec), this.d.tolerances);
    if (!(await this.d.ledger.has(`match:${rec.id}`))) {
      await this.d.matchStore.insert(rec.id, null, outcome);
      await this.d.ledger.add(`match:${rec.id}`);
    }
    if (outcome.result !== 'ok') {
      return this.finishAttention(rec, doneKey, 'needs_attention', [`MATCH_${outcome.result.toUpperCase()}`]);
    }

    await this.step(rec, 'propose_payment_draft', 'p2p-drafter');
    const draft = await this.d.drafts.propose({
      invoiceId: rec.id,
      amountMinor: inv.grossMinor,
      currency: inv.currency,
      splitPayment: check.mpp === true,
    });

    // Krok approval: dokladnie jedna pozycja inboxu, jedyna decyzja czlowieka.
    const taint: TaintLevel = rec.taint;
    const requiresContentPreview = taint === 'untrusted';
    const type = intentSubject('payment', 'draft');
    const zone = assignZone({ type, requiresContentPreview, taint });
    await this.enqueueOnce(`draft:${rec.id}`, {
      intentId: `p2p-draft-${rec.id}`,
      agentId: 'p2p-drafter',
      type,
      requiresContentPreview,
      taint,
      payload: { invoiceId: rec.id, draftId: draft.id, amountMinor: inv.grossMinor, currency: inv.currency, vendorNipHash: inv.nip ? hashNip(inv.nip) : null },
    });
    await this.d.ledger.add(doneKey);
    return { status: 'draft_proposed', reasons: [], zone, draftId: draft.id };
  }

  private async finishAttention(rec: InvoiceRecord, doneKey: string, status: 'blocked' | 'needs_attention', reasons: string[]): Promise<P2pRunResult> {
    // Wymaga uwagi: zawsze z podgladem tresci, nigdy w strefie rutynowej.
    const type = intentSubject('p2p', 'needs_attention');
    const zone = assignZone({ type, requiresContentPreview: true, taint: rec.taint });
    await this.enqueueOnce(`attn:${rec.id}`, {
      intentId: `p2p-attn-${rec.id}`,
      agentId: 'p2p-verifier',
      type,
      requiresContentPreview: true,
      taint: rec.taint,
      payload: { invoiceId: rec.id, status, reasons },
    });
    await this.d.ledger.add(doneKey);
    return { status, reasons, zone, draftId: null };
  }
}

/** Paczkowanie rutyny: tylko pozycje o zerowym taincie (trusted) i strefie routine; reszta idzie od razu. */
export class RoutineBatcher {
  private readonly buf: Parameters<InboxSink['enqueue']>[0][] = [];
  constructor(private readonly sink: InboxSink) {}
  get pending(): number {
    return this.buf.length;
  }
  async add(item: Parameters<InboxSink['enqueue']>[0]): Promise<'batched' | 'sent'> {
    const zone = assignZone({ type: item.type, requiresContentPreview: item.requiresContentPreview, ...(item.taint ? { taint: item.taint } : {}) });
    if (zone === 'routine' && item.taint === 'trusted') {
      this.buf.push(item);
      return 'batched';
    }
    await this.sink.enqueue(item);
    return 'sent';
  }
  async flush(): Promise<number> {
    const n = this.buf.length;
    for (const i of this.buf.splice(0)) await this.sink.enqueue(i);
    return n;
  }
}
