import {
  EVT_INTERNAL_MESSAGE,
  classifyTaintSource,
  createError,
  deriveTaint,
  type ActionableError,
  type AuditSink,
  type Clock,
  type TaintLevel,
} from '@acos/contracts';
import { checkCausationDepth, childDepth, effectiveMaxDepth } from './depth.js';
import { detectLoop, type LoopReason } from './loop.js';
import type { InternalCommStore, Party } from './store.js';
import type { Queryable } from '../safety/counter-store.js';

// Incydent wstrzymania kolejki (tabela incidents, kind=other). Zapis wymaga roli compliance (0016 odbiera app_rw INSERT).
export interface IncidentSink {
  open(i: { kind: 'other'; severity: 'low' | 'medium' | 'high'; detectedAtMs: number }): Promise<string>;
}
export interface AlertSink {
  notify(a: { code: string; threadId: string; correlationId: string; incidentId: string }): Promise<void>;
}

export class InMemoryIncidentSink implements IncidentSink {
  readonly incidents: Array<{ id: string; kind: 'other'; severity: string; detectedAtMs: number }> = [];
  async open(i: { kind: 'other'; severity: 'low' | 'medium' | 'high'; detectedAtMs: number }): Promise<string> {
    const id = `incident-${String(this.incidents.length + 1)}`;
    this.incidents.push({ id, ...i });
    return id;
  }
}
export class FakeAlertSink implements AlertSink {
  readonly alerts: Array<{ code: string; threadId: string; correlationId: string; incidentId: string }> = [];
  async notify(a: { code: string; threadId: string; correlationId: string; incidentId: string }): Promise<void> {
    this.alerts.push(a);
  }
}

export class PgIncidentSink implements IncidentSink {
  constructor(private readonly db: Queryable) {}
  async open(i: { kind: 'other'; severity: 'low' | 'medium' | 'high'; detectedAtMs: number }): Promise<string> {
    const { rows } = await this.db.query(
      `INSERT INTO incidents (kind, severity, detected_at) VALUES ($1, $2, to_timestamp($3 / 1000.0)) RETURNING id`,
      [i.kind, i.severity, i.detectedAtMs],
    );
    return String(rows[0]?.['id']);
  }
}

export interface SendRequest {
  messageId: string;
  threadId: string;
  sender: Party;
  recipient: Party;
  // Id wiadomosci (lub zdarzenia zrodlowego), ktora wywolala te wiadomosc.
  causationId: string;
  // Zrodla taintu wlasne (np. "email:...", "human:..."); taint dziedziczony z rodzica.
  taintSources: string[];
  correlationId: string;
}

export interface AcceptedMessage {
  subject: typeof EVT_INTERNAL_MESSAGE;
  id: string;
  threadId: string;
  causationId: string;
  causationDepth: number;
  from: Party;
  to: Party;
  taint: TaintLevel;
}

export type SendResult =
  | { ok: true; message: AcceptedMessage }
  | { ok: false; rule: string; error: ActionableError; paused: boolean };

export interface InternalCommDeps {
  store: InternalCommStore;
  audit: AuditSink;
  incidents: IncidentSink;
  alerts: AlertSink;
  clock: Clock;
  // Wartosc instance_settings.max_causation_depth (null = brak, uzyj sufitu).
  maxDepthSetting: () => Promise<number | null>;
  publish?: (m: AcceptedMessage) => Promise<void>;
}

const ACTOR_ID = '00000000-0000-4000-8000-0000000000a5';

export class InternalCommService {
  constructor(private readonly deps: InternalCommDeps) {}

  async send(req: SendRequest): Promise<SendResult> {
    const { store } = this.deps;
    const reject = async (rule: string, code: 'FORBIDDEN' | 'CONFLICT' | 'NOT_FOUND' | 'VALIDATION_FAILED', message: string): Promise<SendResult> => {
      const error = createError({ code, message, correlation_id: req.correlationId });
      await this.audit('rejected', req, rule);
      return { ok: false, rule, error, paused: false };
    };

    const thread = await store.getThread(req.threadId);
    if (!thread) return reject('thread_not_found', 'NOT_FOUND', 'Nie ma takiego watku.');
    if (thread.status !== 'open') {
      return reject('thread_paused', 'CONFLICT', 'Watek jest wstrzymany lub zamkniety; wznowienie wymaga decyzji czlowieka.');
    }
    if (!(await store.isParticipant(req.threadId, req.sender)) || !(await store.isParticipant(req.threadId, req.recipient))) {
      return reject('not_participant', 'FORBIDDEN', 'Nadawca i adresat musza byc uczestnikami watku.');
    }

    const parent = await store.getLineage(req.causationId);
    if (parent && parent.threadId !== req.threadId) {
      return reject('foreign_causation', 'FORBIDDEN', 'Wiadomosc zrodlowa nalezy do innego watku.');
    }
    // Agent nie moze zaczac nowego lancucha (zerowanie glebokosci): musi odpowiadac na wiadomosc w watku.
    if (!parent && req.sender.kind === 'agent') {
      return reject('agent_root_forbidden', 'VALIDATION_FAILED', 'Agent moze wyslac wiadomosc tylko jako odpowiedz na wiadomosc w watku.');
    }

    const depth = parent ? childDepth(parent.depth) : 0;
    // Taint propaguje sie: najnizszy poziom z rodzica i wlasnych zrodel (brak wejsc = untrusted).
    const inputs: TaintLevel[] = req.taintSources.map(classifyTaintSource);
    if (parent) inputs.push(parent.taint);
    const taint = deriveTaint(inputs);

    const loop = await detectLoop(store, {
      id: req.messageId, threadId: req.threadId, causationId: req.causationId, from: req.sender, to: req.recipient,
    });
    if (loop) return this.pause(req, loop, 'CONFLICT', `Wykryto petle w lancuchu zlecen (${loop}); kolejka wstrzymana.`);

    const max = effectiveMaxDepth(await this.deps.maxDepthSetting());
    const d = checkCausationDepth(depth, max, req.correlationId);
    if (!d.ok) return this.pause(req, 'depth_exceeded', 'DEPTH_EXCEEDED', d.error.message, d.error);

    await store.recordMessage({
      id: req.messageId, threadId: req.threadId, causationId: req.causationId, depth,
      from: req.sender, to: req.recipient, taint,
    });
    const message: AcceptedMessage = {
      subject: EVT_INTERNAL_MESSAGE, id: req.messageId, threadId: req.threadId, causationId: req.causationId,
      causationDepth: depth, from: req.sender, to: req.recipient, taint,
    };
    await this.audit('accepted', req, 'ok', { depth, max_depth: max });
    if (this.deps.publish) await this.deps.publish(message);
    return { ok: true, message };
  }

  private async pause(
    req: SendRequest,
    reason: LoopReason | 'depth_exceeded',
    code: 'CONFLICT' | 'DEPTH_EXCEEDED',
    message: string,
    prebuilt?: ActionableError,
  ): Promise<SendResult> {
    const nowMs = this.deps.clock.nowMs();
    await this.deps.store.pauseThread(req.threadId, reason, nowMs);
    const incidentId = await this.deps.incidents.open({ kind: 'other', severity: 'medium', detectedAtMs: nowMs });
    await this.deps.alerts.notify({ code: reason, threadId: req.threadId, correlationId: req.correlationId, incidentId });
    await this.audit('paused', req, reason);
    const error = prebuilt ?? createError({ code, message, correlation_id: req.correlationId });
    return { ok: false, rule: reason, error, paused: true };
  }

  private async audit(decision: string, req: SendRequest, rule: string, extra: Record<string, number> = {}): Promise<void> {
    await this.deps.audit.append({
      actor: { kind: 'system', id: ACTOR_ID },
      action: `internal.message.${decision}`,
      meta: { decision, rule, thread_id: req.threadId, message_id: req.messageId, correlation_id: req.correlationId, ...extra },
    });
  }
}
