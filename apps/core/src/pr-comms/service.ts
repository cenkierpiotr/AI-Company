import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { DomainError, requireHuman, textIn, type Actor } from '../w53-common/errors.js';
import type { PrStore } from './store.js';
import { PR_AGENT_ID, PR_PUBLISH_INTENT, SENTIMENTS, STATEMENT_KINDS, type Mention, type Sentiment, type Statement, type StatementKind } from './types.js';

export interface PrServiceDeps {
  clock: Clock;
  store: PrStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * PR: szkice komunikatow i oswiadczen kryzysowych. Agent tworzy WYLACZNIE szkice; publikacja wymaga decyzji
 * czlowieka innego niz autor szkicu (cztery oczy). Sam modul nic nie wysyla na zewnatrz.
 */
export class PrService {
  private readonly id: () => string;
  constructor(private readonly d: PrServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private async must(id: string): Promise<Statement> {
    const s = await this.d.store.getStatement(id);
    if (!s) throw new DomainError('NOT_FOUND', 'Nie znaleziono komunikatu.');
    return s;
  }

  /** Szkic komunikatu; ten sam rodzaj i tytul drugi raz zwraca istniejacy szkic. Kryzysowe oznaczane jako pilne. */
  async draftStatement(input: { kind: StatementKind; title: string; body: string }, actor: Actor): Promise<{ statement: Statement; created: boolean }> {
    if (!STATEMENT_KINDS.includes(input.kind)) throw new DomainError('INVALID', 'Nieznany rodzaj komunikatu.');
    const title = textIn(input.title, 1, 200, 'Tytul');
    const body = textIn(input.body, 1, 8000, 'Tresc');
    const res = await this.d.store.insertStatement({
      id: this.id(),
      kind: input.kind,
      title,
      body,
      status: 'draft',
      urgent: input.kind !== 'press_release',
      draftedBy: actor.id,
      decidedBy: null,
      createdAt: this.nowIso(),
      decidedAt: null,
      publishedAt: null,
    });
    if (res.created) await this.audit(actor, 'pr.statement.drafted', { statement_id: res.statement.id, kind: input.kind });
    return res;
  }

  /** Zgloszenie szkicu do zatwierdzenia: wylacznie pozycja w inboxie (intent.pr.publish), bez wysylki. */
  async submitForApproval(statementId: string, actor: Actor): Promise<{ intentId: string }> {
    const s = await this.must(statementId);
    const moved = await this.d.store.transition(s.id, ['draft'], { status: 'pending_approval' });
    if (!moved) throw new DomainError('CONFLICT', 'Komunikat nie jest szkicem (juz zgloszony lub zamkniety).');
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PR_AGENT_ID,
      type: PR_PUBLISH_INTENT,
      requiresContentPreview: true,
      payload: { statement_id: s.id, kind: s.kind, urgent: s.urgent, title: s.title, body: s.body },
      taint: 'internal',
    });
    await this.audit(actor, 'pr.statement.submitted', { statement_id: s.id, intent_id: intentId });
    return { intentId };
  }

  /** Decyzja czlowieka; autor szkicu nie zatwierdza wlasnego komunikatu. */
  async decide(statementId: string, approve: boolean, actor: Actor): Promise<Statement> {
    requireHuman(actor, 'Decyzja o komunikacie');
    const s = await this.must(statementId);
    if (s.draftedBy === actor.id) throw new DomainError('FORBIDDEN', 'Autor szkicu nie moze go zatwierdzic.');
    const next = await this.d.store.transition(s.id, ['pending_approval'], { status: approve ? 'approved' : 'rejected', decidedBy: actor.id, decidedAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', 'Komunikat nie oczekuje na decyzje.');
    await this.audit(actor, approve ? 'pr.statement.approved' : 'pr.statement.rejected', { statement_id: s.id });
    return next;
  }

  /** Odnotowanie publikacji (po zatwierdzeniu): tylko czlowiek, tylko status approved. */
  async markPublished(statementId: string, actor: Actor): Promise<Statement> {
    requireHuman(actor, 'Publikacja komunikatu');
    const s = await this.must(statementId);
    const next = await this.d.store.transition(s.id, ['approved'], { status: 'published', publishedAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', 'Publikacja wymaga zatwierdzonego komunikatu.');
    await this.audit(actor, 'pr.statement.published', { statement_id: s.id });
    return next;
  }

  /** Wzmianka z monitoringu mediow; idempotentna po externalId. */
  async recordMention(input: { externalId: string; source: string; headline: string; sentiment: Sentiment }, actor: Actor): Promise<{ mention: Mention; created: boolean }> {
    if (!SENTIMENTS.includes(input.sentiment)) throw new DomainError('INVALID', 'Nieznana tonacja.');
    const m: Mention = {
      id: this.id(),
      externalId: textIn(input.externalId, 1, 200, 'Identyfikator zewnetrzny'),
      source: textIn(input.source, 1, 200, 'Zrodlo'),
      headline: textIn(input.headline, 1, 500, 'Naglowek'),
      sentiment: input.sentiment,
      seenAt: this.nowIso(),
    };
    const res = await this.d.store.insertMention(m);
    if (res.created) await this.audit(actor, 'pr.mention.recorded', { mention_id: res.mention.id, sentiment: m.sentiment });
    return res;
  }

  /** Sygnal kryzysowy: liczba negatywnych wzmianek w oknie >= prog. Tylko odczyt, bez akcji. */
  async crisisSignal(windowHours = 24, threshold = 3): Promise<{ negative: number; crisis: boolean }> {
    if (!Number.isInteger(windowHours) || windowHours < 1 || windowHours > 720) throw new DomainError('INVALID', 'Okno: 1-720 godzin.');
    if (!Number.isInteger(threshold) || threshold < 1) throw new DomainError('INVALID', 'Prog musi byc dodatni.');
    const since = new Date(this.d.clock.now().getTime() - windowHours * 3_600_000).toISOString();
    const negative = await this.d.store.countNegativeSince(since);
    return { negative, crisis: negative >= threshold };
  }

  list(status?: Statement['status']): Promise<Statement[]> {
    return this.d.store.listStatements(status);
  }
}
