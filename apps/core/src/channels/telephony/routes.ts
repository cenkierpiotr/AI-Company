import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { Clock } from '@acos/contracts';
import { UnknownChannelError, type ChannelDispatcher, type ChannelRegistry, type DispatchActor } from '../index.js';
import { DLR_SIGNATURE_HEADER, FixedWindowRateLimiter, extractDlrToken, verifyDlrSignature, verifyDlrToken, verifyWebhook } from './security.js';
import { DLR_TIMESTAMP_HEADER, DlrReplayGuard, type DlrReplayOptions } from './dlr-replay.js';
import type { CallEventParser, ChannelEventSink, OptOutRecorder, RecipientResolver, SmsCallbackParser } from './types.js';

// D-03 / ADR-0013: endpointy SIP (zdarzenia polaczen, click-to-call) i SMS (wysylka, callback statusu/odpowiedzi).
// Wysylki wylacznie przez ChannelDispatcher (bramki zgodnosci, draft domyslnie, approval, kill-switch).
export interface TelephonyRouteDeps {
  dispatcher: ChannelDispatcher;
  registry: ChannelRegistry;
  sink: ChannelEventSink;
  optOuts: OptOutRecorder;
  resolver: RecipientResolver;
  callParsers: ReadonlyMap<string, CallEventParser>;
  smsParsers: ReadonlyMap<string, SmsCallbackParser>;
  // Sekret HMAC webhooka per kanal (z env/SecretStore); brak = odrzucenie.
  webhookSecret(channel: string): string | undefined;
  authenticate(req: FastifyRequest): Promise<DispatchActor | undefined>;
  clock: Clock;
  rateLimit?: { max: number; windowMs: number };
  dlrReplay?: DlrReplayOptions;
  // ACOS_DLR_REQUIRE_SIGNATURE=1: DLR url-token wymaga podpisu HMAC (sam token jest odrzucany).
  dlrRequireSignature?: boolean;
}

const CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const SendSchema = z
  .object({
    channel: z.string().regex(CODE),
    agentId: z.string().uuid(),
    recipientRef: z.string().uuid(),
    body: z.unknown(),
    aiLabeled: z.boolean(),
    recipientTz: z.string().max(64).optional(),
    execute: z.boolean().optional(),
    approvalId: z.string().max(128).optional(),
  })
  .strict();
const SmsBodySchema = z.object({ text: z.string().min(1).max(1600) }).strict();

// Slowa wypisania (po normalizacji: wielkie litery, bez diakrytykow).
const OPT_OUT = new Set(['STOP', 'STOP ALL', 'WYPISZ', 'WYPISZ MNIE', 'REZYGNUJE', 'UNSUBSCRIBE', 'END', 'CANCEL', 'QUIT']);
export function isOptOutText(text: string): boolean {
  const n = text.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/\s+/g, ' ').trim();
  return OPT_OUT.has(n);
}

// Duplikat (replay) dostawcy z wymaganym ACK (Jasmin: 'ACK/Jasmin') musi dostac to samo ACK, inaczej dostawca ponawia callback bez konca.
function duplicateReply(reply: FastifyReply, ackBody: string | undefined): FastifyReply {
  return ackBody ? reply.code(200).type('text/plain').send(ackBody) : reply.code(200).send({ ok: true, duplicate: true });
}

export function registerChannelTelephonyRoutes(app: FastifyInstance, deps: TelephonyRouteDeps): void {
  const limiter = new FixedWindowRateLimiter(deps.clock, deps.rateLimit?.max ?? 120, deps.rateLimit?.windowMs ?? 60_000);

  const dlrGuard = new DlrReplayGuard(deps.clock, deps.dlrReplay);

  const limited = (key: string, reply: FastifyReply): boolean => {
    const r = limiter.check(key);
    if (r.allowed) return false;
    void reply.code(429).header('retry-after', String(Math.max(1, Math.ceil(r.retryAfterMs / 1000)))).send({ error: 'rate_limited' });
    return true;
  };

  // Uwierzytelnienie webhooka: HMAC nad surowym body + znacznik czasu (anty-replay w oknie tolerancji).
  const authWebhook = (channel: string, req: FastifyRequest, raw: string): { ok: true } | { ok: false; reasonCode: string } => {
    const h = (n: string): string | undefined => {
      const v = req.headers[n];
      return typeof v === 'string' ? v : undefined;
    };
    return verifyWebhook({
      secret: deps.webhookSecret(channel) ?? '',
      rawBody: raw,
      signatureHeader: h('x-acos-signature'),
      timestampHeader: h('x-acos-timestamp'),
      clock: deps.clock,
    });
  };

  // T-02: dedup webhookow HMAC (replay w oknie tolerancji): id = kanal + sygnatura + znacznik czasu + surowe body.
  const hmacEventId = (channel: string, req: FastifyRequest, raw: string): string =>
    DlrReplayGuard.eventId(`hmac|${channel}|${String(req.headers['x-acos-signature'] ?? '')}|${String(req.headers['x-acos-timestamp'] ?? '')}`, {}, raw);

  const parsePayload = (req: FastifyRequest, raw: string): unknown => {
    const ct = String(req.headers['content-type'] ?? '');
    if (ct.startsWith('application/x-www-form-urlencoded')) return Object.fromEntries(new URLSearchParams(raw));
    return JSON.parse(raw);
  };

  const submit = async (req: FastifyRequest, reply: FastifyReply, kind: 'voice' | 'sms', limitPrefix: string): Promise<void> => {
    const actor = await deps.authenticate(req);
    if (!actor) return void reply.code(401).send({ error: 'unauthorized' });
    if (limited(`${limitPrefix}|${actor.kind}|${actor.id}`, reply)) return;
    let json: unknown;
    try {
      json = JSON.parse(String(req.body));
    } catch {
      return void reply.code(400).send({ error: 'invalid_json' });
    }
    const parsed = SendSchema.safeParse(json);
    if (!parsed.success) return void reply.code(400).send({ error: 'validation_failed' });
    const d = parsed.data;
    const adapter = deps.registry.get(d.channel);
    if (!adapter) return void reply.code(404).send({ error: 'unknown_channel' });
    if (adapter.kind !== kind) return void reply.code(400).send({ error: 'channel_kind_mismatch' });
    if (kind === 'sms' && !SmsBodySchema.safeParse(d.body).success) return void reply.code(400).send({ error: 'validation_failed' });
    try {
      const out = await deps.dispatcher.submit({
        channel: d.channel,
        agentId: d.agentId,
        actor,
        message: { recipientRef: d.recipientRef, body: d.body, meta: { aiLabeled: d.aiLabeled, ...(d.recipientTz ? { recipientTz: d.recipientTz } : {}) } },
        ...(d.execute !== undefined ? { execute: d.execute } : {}),
        ...(d.approvalId ? { approvalId: d.approvalId } : {}),
      });
      const base = { status: out.status, dispatchId: out.dispatch.id };
      if (out.status === 'draft' || out.status === 'sent') return void reply.code(202).send(base);
      return void reply.code(out.status === 'blocked' ? 409 : 502).send({ ...base, reasonCode: out.reasonCode });
    } catch (e) {
      if (e instanceof UnknownChannelError) return void reply.code(404).send({ error: 'unknown_channel' });
      throw e;
    }
  };

  void app.register(
    async (scope) => {
      // Surowe body jako string (HMAC liczony nad dokladnymi bajtami).
      for (const ct of ['application/json', 'application/x-www-form-urlencoded']) {
        scope.addContentTypeParser(ct, { parseAs: 'string' }, (_req, body, done) => done(null, body));
      }

      scope.post('/v1/channels/sip/events/:channel', async (req, reply) => {
        const { channel } = req.params as { channel: string };
        const parser = deps.callParsers.get(channel);
        if (!parser) return reply.code(404).send({ error: 'unknown_channel' });
        // Limiter dopiero po sprawdzeniu kanalu: dowolny segment URL nie zapycha mapy kluczy.
        if (limited(`evt|${channel}|${req.ip}`, reply)) return;
        const raw = String(req.body ?? '');
        const auth = authWebhook(channel, req, raw);
        if (!auth.ok) return reply.code(401).send({ error: auth.reasonCode });
        const id = hmacEventId(channel, req, raw);
        if (dlrGuard.check(id, undefined) === 'replay') return reply.code(200).send({ ok: true, duplicate: true });
        try {
          let payload: unknown;
          try {
            payload = parsePayload(req, raw);
          } catch {
            dlrGuard.release(id);
            return reply.code(400).send({ error: 'invalid_json' });
          }
          const event = parser.parseCallEvent(payload);
          if (!event) return reply.code(202).send({ ok: true, ignored: true });
          await deps.sink.call(event);
          return reply.code(202).send({ ok: true });
        } catch (e) {
          dlrGuard.release(id);
          throw e;
        }
      });

      scope.post('/v1/channels/sms/callback/:channel', async (req, reply) => {
        const { channel } = req.params as { channel: string };
        const parser = deps.smsParsers.get(channel);
        if (!parser) return reply.code(404).send({ error: 'unknown_channel' });
        if (limited(`cb|${channel}|${req.ip}`, reply)) return;
        const raw = String(req.body ?? '');
        let dlrEventId: string | undefined;
        if (parser.callbackAuth === 'url-token') {
          const secret = deps.webhookSecret(channel) ?? '';
          const first = (v: string | string[] | undefined): string | undefined => (Array.isArray(v) ? v[0] : v);
          const tsHeader = first(req.headers[DLR_TIMESTAMP_HEADER]);
          const sigOk = verifyDlrSignature(secret, tsHeader, raw, first(req.headers[DLR_SIGNATURE_HEADER]));
          const tokenOk = !deps.dlrRequireSignature && verifyDlrToken(secret, channel, extractDlrToken(req.query, req.headers as Record<string, unknown>));
          if (!sigOk && !tokenOk) return reply.code(401).send({ error: 'signature_invalid' });
          const tsRaw = tsHeader;
          const id = DlrReplayGuard.eventId(channel, req.query, raw);
          const verdict = dlrGuard.check(id, tsRaw);
          if (verdict === 'stale_timestamp') return reply.code(401).send({ error: 'timestamp_out_of_window' });
          if (verdict === 'replay') return duplicateReply(reply, parser.callbackAckBody);
          dlrEventId = id;
        } else {
          const auth = authWebhook(channel, req, raw);
          if (!auth.ok) return reply.code(401).send({ error: auth.reasonCode });
          const id = hmacEventId(channel, req, raw);
          if (dlrGuard.check(id, undefined) === 'replay') return duplicateReply(reply, parser.callbackAckBody);
          dlrEventId = id;
        }
        // S-01: nieudane przetwarzanie zwalnia id w dedupie (inaczej ponowienie dostawcy bylo gubione jako duplikat).
        const dlrRelease = (): void => {
          if (dlrEventId) dlrGuard.release(dlrEventId);
        };
        try {
          let payload: unknown;
          try {
            payload = parsePayload(req, raw);
          } catch {
            dlrRelease();
            return reply.code(400).send({ error: 'invalid_json' });
          }
          const res = parser.parseSmsCallback(payload);
          const ack = parser.callbackAckBody;
          if (!res) return ack ? reply.code(200).type('text/plain').send(ack) : reply.code(202).send({ ok: true, ignored: true });
          if (res.status) await deps.sink.smsStatus(res.status);
          if (res.reply) {
            const recipientRef = await deps.resolver.refForNumber(res.reply.from);
            const optOut = isOptOutText(res.reply.body);
            if (optOut && recipientRef) {
              // Wypisanie obowiazuje od razu dla wszystkich kanatow (RODO/ePrivacy) i dla tego kanalu.
              await deps.optOuts.record('*', recipientRef, 'sms_reply_stop');
              await deps.optOuts.record(channel, recipientRef, 'sms_reply_stop');
            }
            await deps.sink.smsReply({ ...res.reply, recipientRef, optOut });
          }
          return ack ? reply.code(200).type('text/plain').send(ack) : reply.code(202).send({ ok: true });
        } catch (e) {
          dlrRelease();
          throw e;
        }
      });

      scope.post('/v1/channels/sip/click-to-call', (req, reply) => submit(req, reply, 'voice', 'c2c'));
      scope.post('/v1/channels/sms/send', (req, reply) => submit(req, reply, 'sms', 'sms'));
    },
  );
}
