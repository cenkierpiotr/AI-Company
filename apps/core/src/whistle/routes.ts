import {
  AiLiteracyRecordRequestSchema,
  WhistleReportRequestSchema,
  createError,
  toHttp,
  type ActionableError,
  type AuditSink,
  type Clock,
} from '@acos/contracts';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { HumanIdentity, Identity } from '../auth/tokens.js';
import { addCalendarDays } from '../time/timers.js';
import type { WhistleSettings } from './settings.js';
import { anonymizeCaseNumber, type StoredReport, type WhistleStore } from './store.js';

// Zapis treści z PII (treść zgłoszenia) do vault: zwraca szyfrogram i id rekordu.
// PiiVaultRepo z @acos/db spełnia ten interfejs po opakowaniu (klucz instancji, crypto-shredding).
export interface WhistleVault {
  write(subjectId: string, field: string, value: string): Promise<{ id: string; ciphertext: Buffer }>;
  read(id: string): Promise<string>;
}

export interface WhistleRouteDeps {
  store: WhistleStore;
  vault: WhistleVault;
  audit: AuditSink;
  clock: Clock;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
  /** Bieżące ustawienia kanału (odczyt instance_settings przy każdym żądaniu). */
  settings(): (WhistleSettings & { tz: string }) | Promise<WhistleSettings & { tz: string }>;
}

const SYSTEM_ACTOR = '00000000-0000-0000-0000-000000000000';
const MAX_REPORTS_PER_WINDOW = 20;
const MAX_REPORTS_PER_SOURCE = 3;
const MAX_VERIFY_PER_SOURCE = 30;
const RATE_WINDOW_MS = 15 * 60_000;
const MAX_TRACKED_SOURCES = 10_000;

// Limit zgłoszeń per okno: globalny oraz per źródło (F-11). Źródło to HMAC adresu z solą losową,
// żyjącą tylko w pamięci procesu: adres IP nie jest nigdzie zapisywany ani logowany, a po restarcie
// licznik znika. Limit per źródło nie pozwala jednemu klientowi zająć całego limitu globalnego.
export class WhistleThrottle {
  private windowStart = 0;
  private count = 0;
  private readonly sources = new Map<string, { windowStart: number; count: number }>();
  private readonly salt = randomBytes(32);

  constructor(
    private readonly clock: Clock,
    private readonly maxGlobal: number | undefined,
    private readonly maxPerSource: number,
  ) {}

  private key(ip: string): string {
    return createHmac('sha256', this.salt).update(ip).digest('base64url');
  }

  check(ip: string): { allowed: boolean; retryAfterMs: number } {
    const now = this.clock.nowMs();
    if (this.maxGlobal !== undefined) {
      if (now - this.windowStart >= RATE_WINDOW_MS) {
        this.windowStart = now;
        this.count = 0;
      }
      if (this.count >= this.maxGlobal) {
        return { allowed: false, retryAfterMs: this.windowStart + RATE_WINDOW_MS - now };
      }
    }
    const e = this.sources.get(this.key(ip));
    if (e && now - e.windowStart < RATE_WINDOW_MS && e.count >= this.maxPerSource) {
      return { allowed: false, retryAfterMs: e.windowStart + RATE_WINDOW_MS - now };
    }
    return { allowed: true, retryAfterMs: 0 };
  }

  hit(ip: string): void {
    const now = this.clock.nowMs();
    this.count++;
    const k = this.key(ip);
    const e = this.sources.get(k);
    if (e && now - e.windowStart < RATE_WINDOW_MS) {
      e.count++;
      return;
    }
    if (this.sources.size >= MAX_TRACKED_SOURCES) {
      for (const [sk, v] of this.sources) if (now - v.windowStart >= RATE_WINDOW_MS) this.sources.delete(sk);
      // Drugi etap: wypychamy najstarsze wpisy (kolejnosc wstawiania), nigdy nie zerujemy wszystkich limitow (R-21).
      while (this.sources.size >= MAX_TRACKED_SOURCES) {
        const oldest = this.sources.keys().next().value;
        if (oldest === undefined) break;
        this.sources.delete(oldest);
      }
    }
    this.sources.set(k, { windowStart: now, count: 1 });
  }
}

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers({ ...h.headers, 'Cache-Control': 'no-store' }).send(h.body);
}

const toListed = (r: Omit<StoredReport, 'ciphertext' | 'vaultRef'>) => ({
  id: r.id,
  case_number: r.caseNumber,
  received_at: r.receivedAt.toISOString(),
  status: r.status,
  acknowledged: r.status !== 'new',
  ack_due_at: r.ackDueAt ? r.ackDueAt.toISOString() : null,
});

/**
 * Rejestruje trasy kanału zgłoszeń nieprawidłowości i szkoleń AI literacy.
 *
 * Anonimowość: POST /whistle/reports celowo NIE wymaga sesji i ignoruje nagłówki
 * identyfikujące (IP, user-agent, cookie). Treść trafia do vault (szyfrogram),
 * do sklepu trafia tylko kopia koperty AES-GCM i losowy numer sprawy.
 *
 * Dostęp do odczytu: wyłącznie konta o roli wskazanej w settings().access_role.
 */
export function registerWhistleRoutes(app: FastifyInstance, deps: WhistleRouteDeps): void {
  const throttle = new WhistleThrottle(deps.clock, MAX_REPORTS_PER_WINDOW, MAX_REPORTS_PER_SOURCE);
  const verifyThrottle = new WhistleThrottle(deps.clock, undefined, MAX_VERIFY_PER_SOURCE);

  const accessGuard = async (req: FastifyRequest, reply: FastifyReply): Promise<HumanIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    const role = (await deps.settings()).access_role;
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.kind !== 'human' || who.role !== role) {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Zgłoszenia może czytać wyłącznie wskazana rola.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  // Formularz anonimowy: bez requireSession, bez CSRF (brak sesji do sprawdzenia),
  // z limitem zgłoszeń per okno instancji i per źródło.
  app.post('/api/v1/whistle/reports', async (req, reply) => {
    const cid = randomUUID();
    const parsed = WhistleReportRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawne zgłoszenie.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    const gate = throttle.check(req.ip);
    if (!gate.allowed) {
      await deps.audit.append({
        actor: { kind: 'system', id: SYSTEM_ACTOR },
        action: 'whistle.report_throttled',
        meta: { reason_code: 'rate_limited' },
      });
      return send(
        reply,
        createError({ code: 'RATE_LIMITED', message: 'Zbyt wiele zgłoszeń w krótkim czasie.', correlation_id: cid, retry_after_ms: gate.retryAfterMs }),
      );
    }
    throttle.hit(req.ip);

    const s = await deps.settings();
    const receivedAt = deps.clock.now();
    const ackDueAt = addCalendarDays(receivedAt, s.ack_days, s.tz);
    // Zapis do vault: szyfrogram kluczem instancji. Id rekordu jest losowym UUID
    // (numer zgłoszenia w vault), więc sam nie identyfikuje zgłaszającego.
    const { id: vaultRef, ciphertext } = await deps.vault.write(SYSTEM_ACTOR, 'content', parsed.data.content);
    const caseNumber = anonymizeCaseNumber();
    const { id } = await deps.store.insertReport({ caseNumber, ciphertext, vaultRef, ackDueAt });

    // Audyt: fakt i metadane techniczne, nigdy treść ani numer sprawy (który zna zgłaszający).
    // Id rekordu vault celowo NIE trafia do audytu: wpis nie musi dać się powiązać ze zgłoszeniem.
    await deps.audit.append({
      actor: { kind: 'system', id: SYSTEM_ACTOR },
      action: 'whistle.report_received',
      meta: { kind: 'whistle', count: 1 },
    });
    void id;
    return reply.code(201).headers({ 'Cache-Control': 'no-store' }).send({ case_number: caseNumber, acknowledged: false });
  });

  // Weryfikacja statusu po numerze sprawy: dostępna bez sesji, zwraca tylko metadane.
  app.get('/api/v1/whistle/verify/:caseNumber', async (req, reply) => {
    const cid = randomUUID();
    const vgate = verifyThrottle.check(req.ip);
    if (!vgate.allowed) {
      return send(
        reply,
        createError({ code: 'RATE_LIMITED', message: 'Zbyt wiele zapytań w krótkim czasie.', correlation_id: cid, retry_after_ms: vgate.retryAfterMs }),
      );
    }
    verifyThrottle.hit(req.ip);
    const caseNumber = String((req.params as Record<string, unknown>)['caseNumber'] ?? '');
    const report = await deps.store.findByCaseNumber(caseNumber);
    if (!report) {
      // Odpowiedź niezależna od istnienia numeru (bez potwierdzania, że numer istnieje).
      return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono zgłoszenia o podanym numerze.', correlation_id: cid }));
    }
    return reply.code(200).headers({ 'Cache-Control': 'no-store' }).send({
      case_number: report.caseNumber,
      status: report.status,
      acknowledged: report.status !== 'new',
    });
  });

  // Lista zgłoszeń: tylko rola wskazana w ustawieniach; metadane bez treści.
  app.get('/api/v1/whistle/reports', async (req, reply) => {
    const who = await accessGuard(req, reply);
    if (!who) return reply;
    const reports = await deps.store.listReports();
    return reply
      .code(200)
      .headers({ 'Cache-Control': 'no-store' })
      .send({ reports: reports.map(toListed) });
  });

  // Odczyt pojedynczego zgłoszenia z treścią: tylko rola wskazana w ustawieniach.
  app.get('/api/v1/whistle/reports/:id', async (req, reply) => {
    const who = await accessGuard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const id = String((req.params as Record<string, unknown>)['id'] ?? '');
    const report = await deps.store.findReport(id);
    if (!report) {
      return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono zgłoszenia.', correlation_id: cid }));
    }
    const content = await deps.vault.read(report.vaultRef);
    await deps.audit.append({
      actor: { kind: 'human', id: who.personId },
      action: 'whistle.report_read',
      meta: { kind: 'whistle' },
    });
    return reply.code(200).headers({ 'Cache-Control': 'no-store' }).send({ ...toListed(report), content });
  });

  // Potwierdzenie przyjęcia zgłoszenia (timer ustawowy 7 dni): tylko rola wskazana.
  app.post('/api/v1/whistle/reports/:id/acknowledge', async (req, reply) => {
    const who = await accessGuard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const id = String((req.params as Record<string, unknown>)['id'] ?? '');
    const ok = await deps.store.acknowledgeReport(id);
    if (!ok) {
      return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono zgłoszenia.', correlation_id: cid }));
    }
    await deps.audit.append({
      actor: { kind: 'human', id: who.personId },
      action: 'whistle.report_acknowledged',
      meta: { kind: 'whistle', result: 'ok' },
    });
    return reply.code(204).send();
  });

  // AI literacy: zapis ukończenia modułu przez zalogowaną osobę (person_id z sesji).
  app.post('/api/v1/ai-literacy/records', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who || who.kind !== 'human') {
      return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    }
    const parsed = AiLiteracyRecordRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      return send(
        reply,
        createError({
          code: 'VALIDATION_FAILED',
          message: 'Niepoprawny rekord szkolenia.',
          correlation_id: cid,
          field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
        }),
      );
    }
    const { id } = await deps.store.upsertLiteracy(who.personId, parsed.data.module, deps.clock.now());
    await deps.audit.append({
      actor: { kind: 'human', id: who.personId },
      action: 'ai_literacy.module_completed',
      meta: { kind: parsed.data.module },
    });
    return reply.code(201).headers({ 'Cache-Control': 'no-store' }).send({ id });
  });

  // Widok osobisty: tylko własne rekordy.
  app.get('/api/v1/ai-literacy/records', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who || who.kind !== 'human') {
      return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    }
    const records = await deps.store.listLiteracy(who.personId);
    return reply
      .code(200)
      .headers({ 'Cache-Control': 'no-store' })
      .send({
        records: records.map((r) => ({ id: r.id, person_id: r.personId, module: r.module, completed_at: r.completedAt.toISOString() })),
      });
  });

  // CRUD admina: wszystkie rekordy (admin widzi, kto ukończył szkolenia).
  app.get('/api/v1/ai-literacy/admin/records', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who || who.kind !== 'human' || who.role !== 'admin') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin.', correlation_id: cid }));
    }
    const records = await deps.store.listAllLiteracy();
    return reply
      .code(200)
      .headers({ 'Cache-Control': 'no-store' })
      .send({
        records: records.map((r) => ({ id: r.id, person_id: r.personId, module: r.module, completed_at: r.completedAt.toISOString() })),
      });
  });

}
