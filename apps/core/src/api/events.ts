import { classifyTaintSource, createError, evtSubject, parseEnvelope, toHttp, type ActionableError, type Envelope } from '@acos/contracts';
import type { SecretStore } from '@acos/crypto';
import type { Clock } from '@acos/contracts';
import type { AuditSink } from '@acos/contracts';
import type { PiiDetector } from '@acos/guardrails';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { AUDIT_KEY_NAME, computePayloadHash } from '../audit/hash.js';
import type { AuditPool } from '../audit/pool.js';
import type { Identity } from '../auth/tokens.js';
import type { InboxSink } from '../policy/engine.js';
import { killSwitchGate, type KillSwitchService } from '../safety/kill-switch.js';

export interface PiiWriter {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
}

export interface StoredEvent {
  eventId: string;
  idempotencyKey: string;
  requestHash: string;
  type: string;
  source: string;
  taint: string;
  causationDepth: number;
  subjectId: string | null;
  piiRefs: string[];
  envelope: Record<string, unknown>;
}
export interface AcceptInput {
  event: StoredEvent;
  subject: string;
}
export type AcceptResult = { status: 'created' | 'duplicate'; eventId: string } | { status: 'conflict' };

export interface EventStore {
  find(idempotencyKey: string): Promise<{ eventId: string; requestHash: string } | undefined>;
  // Glebokosc przyczynowa znanego zdarzenia (po id koperty); undefined gdy zdarzenie nieznane.
  depthOf(eventId: string): Promise<number | undefined>;
  // events_received i outbox w jednej transakcji.
  accept(input: AcceptInput): Promise<AcceptResult>;
}

export class InMemoryEventStore implements EventStore {
  readonly events: StoredEvent[] = [];
  readonly outbox: Array<{ subject: string; envelope: Record<string, unknown> }> = [];
  async find(key: string): Promise<{ eventId: string; requestHash: string } | undefined> {
    const e = this.events.find((x) => x.idempotencyKey === key);
    return e ? { eventId: e.eventId, requestHash: e.requestHash } : undefined;
  }
  async depthOf(eventId: string): Promise<number | undefined> {
    return this.events.find((x) => x.eventId === eventId)?.causationDepth;
  }
  async accept(i: AcceptInput): Promise<AcceptResult> {
    const ex = await this.find(i.event.idempotencyKey);
    if (ex) return ex.requestHash === i.event.requestHash ? { status: 'duplicate', eventId: ex.eventId } : { status: 'conflict' };
    this.events.push(i.event);
    this.outbox.push({ subject: i.subject, envelope: i.event.envelope });
    return { status: 'created', eventId: i.event.eventId };
  }
}

export class PgEventStore implements EventStore {
  constructor(private readonly pool: AuditPool) {}

  async find(key: string): Promise<{ eventId: string; requestHash: string } | undefined> {
    const { rows } = await this.pool.query('SELECT event_id, request_hash FROM events_received WHERE idempotency_key = $1', [key]);
    const r = rows[0] as { event_id: string; request_hash: string } | undefined;
    return r ? { eventId: r.event_id, requestHash: r.request_hash } : undefined;
  }

  async depthOf(eventId: string): Promise<number | undefined> {
    const { rows } = await this.pool.query('SELECT causation_depth FROM events_received WHERE event_id = $1 LIMIT 1', [eventId]);
    const r = rows[0] as { causation_depth: number } | undefined;
    return r?.causation_depth;
  }

  async accept({ event: e, subject }: AcceptInput): Promise<AcceptResult> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const ins = await client.query(
        `INSERT INTO events_received
           (event_id, idempotency_key, request_hash, type, source, taint, causation_depth, subject_id, pii_refs, envelope)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::uuid[], $10::jsonb)
         ON CONFLICT ON CONSTRAINT events_received_idempotency_key_uq DO NOTHING
         RETURNING id`,
        [e.eventId, e.idempotencyKey, e.requestHash, e.type, e.source, e.taint, e.causationDepth, e.subjectId, e.piiRefs, JSON.stringify(e.envelope)],
      );
      if (ins.rows.length === 0) {
        await client.query('ROLLBACK');
        // Odczyt na tym samym polaczeniu: pool.query() trzymajac client powodowalo zakleszczenie puli
        // przy serii duplikatow >= max polaczen (kazdy czeka na kolejne, nikt nie zwalnia).
        const { rows: dup } = await client.query('SELECT event_id, request_hash FROM events_received WHERE idempotency_key = $1', [e.idempotencyKey]);
        const row = dup[0] as { event_id: string; request_hash: string } | undefined;
        const ex = row ? { eventId: row.event_id, requestHash: row.request_hash } : undefined;
        if (!ex) return { status: 'conflict' };
        return ex.requestHash === e.requestHash ? { status: 'duplicate', eventId: ex.eventId } : { status: 'conflict' };
      }
      await client.query('INSERT INTO outbox (subject, envelope) VALUES ($1, $2::jsonb)', [subject, JSON.stringify(e.envelope)]);
      await client.query('COMMIT');
      return { status: 'created', eventId: e.eventId };
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }
}

export interface EventsRouteDeps {
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
  killSwitch: KillSwitchService;
  store: EventStore;
  pii: PiiWriter;
  detector: PiiDetector;
  secrets: SecretStore;
  clock: Clock;
  audit: AuditSink;
  inbox: InboxSink;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_DEPTH = 5;
// Typy zdarzen produkowane wylacznie wewnetrznie (outbox/serwisy core); ingest HTTP ich nie przyjmuje.
const RESERVED_TYPES: ReadonlySet<string> = new Set(['approval.decided', 'internal.message', 'task.step']);

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

// Zastępuje ciągi z PII odwołaniem do pii_vault; zwraca przepisany ładunek i id rekordów.
async function vaultPayload(
  value: unknown,
  path: string,
  d: { detector: PiiDetector; pii: PiiWriter; subjectId: string },
  refs: string[],
): Promise<unknown> {
  if (typeof value === 'string') {
    if (!hasPii(value, d.detector)) return value;
    const { id } = await d.pii.write(d.subjectId, path, value);
    refs.push(id);
    return `pii_ref:${id}`;
  }
  if (Array.isArray(value)) {
    const out: unknown[] = [];
    for (const [i, v] of value.entries()) out.push(await vaultPayload(v, `${path}.${i}`, d, refs));
    return out;
  }
  if (isObj(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[k] = await vaultPayload(v, `${path}.${k}`, d, refs);
    return out;
  }
  return value;
}

// Identyfikatory (UUID/urn:uuid) i znaczniki czasu nie są danymi osobowymi, a ich cyfry dają fałszywe trafienia.
const OPAQUE_ID = /^(urn:uuid:)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TS = /^\d{4}-\d{2}-\d{2}T[\d:.]+Z$/;

function hasPii(value: unknown, detector: PiiDetector): boolean {
  if (typeof value === 'string') {
    if (OPAQUE_ID.test(value) || ISO_TS.test(value)) return false;
    return detector.detect(value).length > 0;
  }
  if (Array.isArray(value)) return value.some((v) => hasPii(v, detector));
  if (isObj(value)) return Object.entries(value).some(([k, v]) => detector.detect(k).length > 0 || hasPii(v, detector));
  return false;
}

export function registerEventsRoute(app: FastifyInstance, deps: EventsRouteDeps): void {
  app.post('/api/v1/events', async (req, reply) => {
    const cid = randomUUID();
    const bad = (message: string, field_errors?: Array<{ field: string; message: string }>): FastifyReply =>
      send(reply, createError({ code: 'VALIDATION_FAILED', message, correlation_id: cid, ...(field_errors ? { field_errors } : {}) }));

    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.kind === 'human' && who.role === 'viewer') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Rola viewer nie może wysyłać zdarzeń.', correlation_id: cid }));
    }
    if (who.kind === 'service') {
      const gate = await killSwitchGate(deps.killSwitch, { agentId: who.agentId }, cid);
      if (!gate.ok) return send(reply, gate.error);
    }

    const keyHeader = req.headers['idempotency-key'];
    if (typeof keyHeader !== 'string' || keyHeader.length === 0) {
      return bad('Brak nagłówka Idempotency-Key.', [{ field: 'Idempotency-Key', message: 'Nagłówek jest obowiązkowy.' }]);
    }
    const body: unknown = req.body;
    if (!isObj(body)) return bad('Ciało żądania musi być kopertą zdarzenia (obiekt JSON).');
    if (body['idempotency_key'] !== keyHeader) {
      return bad('Nagłówek Idempotency-Key musi być równy idempotency_key koperty.', [
        { field: 'idempotency_key', message: 'Niezgodność z nagłówkiem Idempotency-Key.' },
      ]);
    }
    const actorId = who.kind === 'human' ? who.personId : who.agentId;
    // F-15: klucz idempotencji ma zakres per aktor (inny aktor nie zablokuje ani nie odczyta cudzego klucza).
    const scopedKey = `${who.kind}:${actorId}:${keyHeader}`;
    const actor = { kind: who.kind === 'human' ? ('human' as const) : ('agent' as const), id: actorId };

    // Zadeklarowana glebokosc jest tylko odrzucana, gdy przekracza limit; zapisywana jest glebokosc
    // liczona serwerowo (F-15): rodzic znany w store + 1, w przeciwnym razie 0 (zrodlo zewnetrzne).
    const parentId = typeof body['causation_id'] === 'string' ? body['causation_id'] : undefined;
    const parentDepth = parentId ? await deps.store.depthOf(parentId) : undefined;
    const declaredDepth = typeof body['causation_depth'] === 'number' && body['causation_depth'] > 0 ? body['causation_depth'] : 0;
    // F-29: pominiecie lub nieznany causation_id nie moze zerowac licznika petli; serwer przyjmuje
    // wieksza z wartosci (rodzic + 1 albo zadeklarowana).
    const serverDepth = Math.max(parentDepth === undefined ? 0 : parentDepth + 1, declaredDepth);
    if (declaredDepth > MAX_DEPTH || serverDepth > MAX_DEPTH) {
      const shown = Math.max(declaredDepth, serverDepth);
      await deps.inbox.enqueue({
        intentId: String(body['intent_id'] ?? cid),
        agentId: actorId,
        type: 'depth_exceeded',
        requiresContentPreview: false,
      });
      return send(
        reply,
        createError({ code: 'DEPTH_EXCEEDED', message: `causation_depth ${shown} przekracza limit ${MAX_DEPTH}.`, correlation_id: cid }),
      );
    }

    const { payload, ...outside } = body;
    if (hasPii(outside, deps.detector) || hasPii(keyHeader, deps.detector)) {
      return bad('Dane osobowe są dozwolone wyłącznie w polu payload.');
    }
    if (isObj(body['actor']) && body['actor']['kind'] === 'agent') {
      return bad('Aktor agent nie może publikować przez ingest (agenci używają intencji).', [
        { field: 'actor.kind', message: 'Niedozwolone dla ingestu.' },
      ]);
    }
    if (who.kind === 'service') {
      // Audyt F-01: token serwisowy (agent) moze zglaszac wylacznie zrodla zewnetrzne (untrusted);
      // deklaracja human:/system:/agent: prala by taint, a actor.kind human podszywalby sie pod czlowieka.
      const declaredSources = [
        ...(typeof body['source'] === 'string' ? [body['source']] : []),
        ...(isObj(body['taint']) && Array.isArray(body['taint']['sources']) ? (body['taint']['sources'] as unknown[]).filter((x): x is string => typeof x === 'string') : []),
      ];
      const actorKind = isObj(body['actor']) ? body['actor']['kind'] : undefined;
      if (declaredSources.some((x) => classifyTaintSource(x) !== 'untrusted') || actorKind === 'human') {
        return send(
          reply,
          createError({ code: 'FORBIDDEN', message: 'Token serwisowy nie może deklarować źródeł human:, system:, agent: ani aktora human.', correlation_id: cid }),
        );
      }
    }

    let subjectHeader = req.headers['x-subject-id'];
    if (Array.isArray(subjectHeader)) subjectHeader = subjectHeader[0];
    if (subjectHeader !== undefined && !UUID.test(subjectHeader)) {
      return bad('X-Subject-Id musi być UUID.', [{ field: 'X-Subject-Id', message: 'Niepoprawny UUID.' }]);
    }

    // Taint wynika ze źródła; deklaracja klienta jest ignorowana, źródło dopisujemy do taint.sources.
    const declared = isObj(body['taint']) && Array.isArray(body['taint']['sources']) ? (body['taint']['sources'] as unknown[]) : [];
    const sources = [...new Set([...declared.filter((s): s is string => typeof s === 'string'), String(body['source'] ?? '')].filter((s) => s !== ''))];
    let env: Envelope;
    try {
      env = parseEnvelope({ ...body, taint: { sources } });
    } catch (e) {
      const issues = (e as { issues?: Array<{ path: Array<string | number>; message: string }> }).issues;
      return bad(
        'Niepoprawna koperta zdarzenia.',
        (issues ?? []).map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
      );
    }
    if (RESERVED_TYPES.has(env.type)) {
      return bad('Typ zdarzenia jest zarezerwowany dla core i nie może być wysłany przez ingest.', [{ field: 'type', message: 'Typ zarezerwowany.' }]);
    }
    const parts = env.type.split('.');
    let subject: string;
    try {
      if (parts.length < 2) throw new Error('typ');
      subject = evtSubject(parts[0] as string, parts.slice(1).join('_'));
    } catch {
      return bad('Pole type musi mieć postać domena.zdarzenie (małe litery, cyfry, podkreślenia).', [
        { field: 'type', message: 'Niepoprawny format typu.' },
      ]);
    }

    const key = await deps.secrets.get(AUDIT_KEY_NAME);
    const requestHash = computePayloadHash(key, body);
    const existing = await deps.store.find(scopedKey);
    if (existing) {
      if (existing.requestHash !== requestHash) {
        return send(reply, createError({ code: 'IDEMPOTENCY_CONFLICT', message: 'Ten Idempotency-Key był użyty z innym ładunkiem.', correlation_id: cid }));
      }
      return reply.code(202).send({ event_id: existing.eventId, status: 'accepted' });
    }

    const piiRefs: string[] = [];
    const piiFound = hasPii(payload, deps.detector);
    const subjectId = subjectHeader ?? (piiFound ? randomUUID() : null);
    const safePayload = piiFound && subjectId ? ((await vaultPayload(payload, 'payload', { detector: deps.detector, pii: deps.pii, subjectId }, piiRefs)) as Record<string, unknown>) : env.payload;
    const stored: Envelope = { ...env, causation_depth: serverDepth, payload: safePayload };

    const res = await deps.store.accept({
      subject,
      event: {
        eventId: env.id,
        idempotencyKey: scopedKey,
        requestHash,
        type: env.type,
        source: env.source,
        taint: env.taint.level,
        causationDepth: serverDepth,
        subjectId,
        piiRefs,
        envelope: stored as unknown as Record<string, unknown>,
      },
    });
    if (res.status === 'conflict') {
      return send(reply, createError({ code: 'IDEMPOTENCY_CONFLICT', message: 'Ten Idempotency-Key był użyty z innym ładunkiem.', correlation_id: cid }));
    }
    if (res.status === 'created') {
      await deps.audit.append({
        actor,
        action: 'event.received',
        meta: { correlation_id: env.correlation_id, count: piiRefs.length, ...(subjectId ? { subject_id: subjectId } : {}) },
        ...(piiRefs[0] ? { piiRef: piiRefs[0] } : {}),
      });
    }
    return reply.code(202).send({ event_id: res.eventId, status: 'accepted' });
  });
}
