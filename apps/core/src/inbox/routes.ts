import { aiContentHeaders, labelAiContent } from '../compliance/ai-content-label.js';
import {
  DecisionKindSchema,
  EVT_APPROVAL_DECIDED,
  InboxStatusSchema,
  InboxZoneSchema,
  createError,
  toHttp,
  type ActionableError,
  type AuditSink,
  type Clock,
  type DecisionKind,
} from '@acos/contracts';
import { createHash, randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { DelegationService } from '../org/delegation.js';
import { killSwitchGate, type KillSwitchService } from '../safety/kill-switch.js';
import { BURST_WINDOW_MS, burstNeedsReason, checkFriction, frictionFor } from './friction.js';
import { aggregateMetrics, type MetricOutcome } from './metrics.js';
import type { InboxRecord, InboxStore } from './store.js';
import type { ContentVault } from './vault.js';

export interface InboxIdentity {
  id: string;
  role: 'admin' | 'approver' | 'viewer' | 'compliance';
}

export interface InboxRouteDeps {
  store: InboxStore;
  audit: AuditSink;
  vault: ContentVault;
  clock: Clock;
  killSwitch?: KillSwitchService;
  // M2-T04: zastepstwa. Bez serwisu tylko role admin/approver moga decydowac.
  delegations?: DelegationService;
  instanceId: string;
  authenticate(req: FastifyRequest): Promise<InboxIdentity | undefined>;
}

const IdSchema = z.uuid();
const DEFAULT_LIMIT = 100;

const QuerySchema = z.object({
  status: InboxStatusSchema.optional(),
  zone: InboxZoneSchema.optional(),
});

const DecisionBodySchema = z
  .strictObject({
    decision: DecisionKindSchema,
    edited_payload: z.record(z.string(), z.unknown()).optional(),
    reason: z.string().min(1).optional(),
    // T09: liczba sekcji podglądu otwartych przez decydenta (deklaracja UI, weryfikowana progiem po stronie serwera).
    expanded_sections: z.number().int().min(0).max(50).optional(),
  })
  .superRefine((b, ctx) => {
    if (b.decision === 'edit' && b.edited_payload === undefined) {
      ctx.addIssue({ code: 'custom', path: ['edited_payload'], message: 'edited_payload jest wymagany dla decyzji edit' });
    }
    if (b.decision !== 'edit' && b.edited_payload !== undefined) {
      ctx.addIssue({ code: 'custom', path: ['edited_payload'], message: 'edited_payload jest dozwolony tylko dla decyzji edit' });
    }
  });

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

function validation(reply: FastifyReply, cid: string, message: string, issues: { path: PropertyKey[]; message: string }[]) {
  return send(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message,
      correlation_id: cid,
      field_errors: issues.map((i) => ({ field: i.path.map(String).join('.') || 'body', message: i.message })),
    }),
  );
}

function toDto(r: InboxRecord) {
  return {
    id: r.id,
    intent_id: r.intentId,
    agent_id: r.agentId,
    type: r.type,
    zone: r.zone,
    status: r.status,
    requires_content_preview: r.requiresContentPreview,
    approver_id: r.approverId,
    created_at: r.createdAt.toISOString(),
    decided_at: r.decidedAt ? r.decidedAt.toISOString() : null,
    friction: frictionFor(r),
  };
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

const urn = (id: string): string => `urn:uuid:${id}`;

export function registerInboxRoutes(app: FastifyInstance, deps: InboxRouteDeps): void {
  // Raport zbiorczy (T09): tylko admin/compliance, bez identyfikatorów osób.
  app.get('/api/v1/inbox/metrics', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    if (who.role !== 'admin' && who.role !== 'compliance') {
      return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin lub compliance.', correlation_id: cid }));
    }
    return reply.code(200).send(aggregateMetrics(await deps.store.metricRows()));
  });

  app.get('/api/v1/inbox', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    const q = QuerySchema.safeParse(req.query);
    if (!q.success) return validation(reply, cid, 'Niepoprawne parametry zapytania.', q.error.issues);
    const filter = { limit: DEFAULT_LIMIT, ...(q.data.status ? { status: q.data.status } : {}), ...(q.data.zone ? { zone: q.data.zone } : {}) };
    const rows = await deps.store.list(filter);
    return reply.code(200).send({ items: rows.map(toDto) });
  });

  app.get('/api/v1/inbox/:id', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    const id = IdSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return validation(reply, cid, 'Niepoprawny identyfikator.', [{ path: ['id'], message: 'oczekiwano UUID' }]);
    const rec = await deps.store.get(id.data);
    if (!rec) return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono pozycji inboxu.', correlation_id: cid }));
    return reply.code(200).send(toDto(rec));
  });

  app.get('/api/v1/inbox/:id/draft', async (req, reply) => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
    const id = IdSchema.safeParse((req.params as { id: string }).id);
    if (!id.success) return validation(reply, cid, 'Niepoprawny identyfikator.', [{ path: ['id'], message: 'oczekiwano UUID' }]);
    // Audyt F-03: tresc szkicu (payload, czesto z PII) tylko dla decydentow: admin/approver albo aktywna delegacja strefy.
    if (who.role !== 'admin' && who.role !== 'approver') {
      const rec = deps.delegations ? await deps.store.get(id.data) : undefined;
      const delegated = rec ? await deps.delegations?.resolveForActor(who.id, rec.zone) : null;
      if (!delegated) {
        return send(reply, createError({ code: 'FORBIDDEN', message: 'Szkic dostępny dla roli admin lub approver albo aktywnej delegacji.', correlation_id: cid }));
      }
    }
    const draft = await deps.store.draft(id.data);
    if (!draft) return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono pozycji inboxu.', correlation_id: cid }));
    await deps.store.markShown(id.data);
    // Art. 50 AI Act: szkic jest trescia agenta AI; etykieta w tresci i naglowkach (niewylaczalna).
    return reply.code(200).headers(aiContentHeaders()).send(labelAiContent({ type: draft.type, taint: draft.taint, payload: draft.payload }));
  });

  app.post('/api/v1/approvals/:id/decision', async (req, reply) => {
    const cid = randomUUID();
    try {
      const who = await deps.authenticate(req);
      if (!who) return send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      const directRole = who.role === 'admin' || who.role === 'approver';
      if (!directRole && !deps.delegations) {
        return send(reply, createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin lub approver.', correlation_id: cid }));
      }
      const rawKey = req.headers['idempotency-key'];
      const key = typeof rawKey === 'string' ? rawKey.trim() : '';
      if (!key) {
        return validation(reply, cid, 'Brak nagłówka Idempotency-Key.', [{ path: ['idempotency-key'], message: 'nagłówek jest wymagany' }]);
      }
      const id = IdSchema.safeParse((req.params as { id: string }).id);
      if (!id.success) return validation(reply, cid, 'Niepoprawny identyfikator.', [{ path: ['id'], message: 'oczekiwano UUID' }]);
      const parsed = DecisionBodySchema.safeParse(req.body);
      if (!parsed.success) return validation(reply, cid, 'Niepoprawne ciało żądania.', parsed.error.issues);
      const body = parsed.data;

      const rec = await deps.store.get(id.data);
      if (!rec) return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono pozycji inboxu.', correlation_id: cid }));

      // Zastepca bez wlasnej roli decyduje tylko z aktywnej delegacji obejmujacej strefe pozycji.
      let delegated: { fromPersonId: string; delegationIds: string[] } | null = null;
      if (!directRole) {
        delegated = (await deps.delegations?.resolveForActor(who.id, rec.zone)) ?? null;
        if (!delegated) {
          return send(
            reply,
            createError({ code: 'FORBIDDEN', message: 'Wymagana rola admin lub approver albo aktywna delegacja.', correlation_id: cid }),
          );
        }
      }

      if (deps.killSwitch) {
        // Globalny kill-switch dotyczy każdej decyzji, także pozycji bez agenta.
        const gate = await killSwitchGate(deps.killSwitch, rec.agentId ? { agentId: rec.agentId } : {}, cid);
        if (!gate.ok) return send(reply, gate.error);
      }

      if (rec.status === 'pending' && body.decision !== 'reject') {
        const now = deps.clock.now().getTime();
        const issues = checkFriction(frictionFor(rec), {
          expandedSections: body.expanded_sections ?? 0,
          dwellMs: rec.shownAt ? now - rec.shownAt.getTime() : null,
        }).map((i) => ({ path: [i.field] as PropertyKey[], message: i.message }));
        if (body.decision === 'approve' && body.reason === undefined) {
          const recent = await deps.store.recentApprovals(who.id, now - BURST_WINDOW_MS);
          if (burstNeedsReason(recent, now)) {
            issues.push({ path: ['reason'], message: 'Seria zatwierdzeń: podaj krótki powód decyzji.' });
          }
        }
        if (issues.length > 0) return validation(reply, cid, 'Decyzja wymaga pełniejszej weryfikacji.', issues);
      }

      const outcome: MetricOutcome = rec.controlItem
        ? body.decision === 'approve'
          ? 'control_missed'
          : 'control_caught'
        : body.decision === 'approve'
          ? 'approved'
          : body.decision === 'edit'
            ? 'edited'
            : 'rejected';

      const fingerprint = createHash('sha256')
        .update(stable({ decision: body.decision, edited_payload: body.edited_payload, reason: body.reason }))
        .digest('hex');

      // Treść z potencjalnym PII trafia do vaultu, a do audytu wyłącznie jako HMAC + piiRef.
      const hasContent = body.edited_payload !== undefined || body.reason !== undefined;
      let piiRef: string | null = null;
      if (hasContent && rec.status === 'pending') {
        const content = { edited_payload: body.edited_payload, reason: body.reason };
        piiRef = (await deps.vault.write(who.id, 'approval_edit', JSON.stringify(content))).id;
      }

      const now = deps.clock.now().toISOString();
      const envelope = {
        id: urn(randomUUID()),
        instance: deps.instanceId,
        spec_version: '1',
        schema_version: '1.0.0',
        type: EVT_APPROVAL_DECIDED,
        source: 'core.inbox',
        actor: { kind: 'human', id: who.id },
        intent_id: urn(rec.intentId),
        causation_depth: 0,
        correlation_id: urn(randomUUID()),
        causation_id: urn(rec.intentId),
        idempotency_key: `approval-decided:${rec.id}`,
        ts: now,
        payload: {
          approval_id: rec.id,
          intent_id: rec.intentId,
          decision: body.decision,
          zone: rec.zone,
          status: body.decision === 'reject' ? 'rejected' : 'approved_draft',
        },
        taint: { level: 'trusted', sources: [`human:${who.id}`] },
      };

      const result = await deps.store.decide(
        {
          approvalId: rec.id,
          decision: body.decision,
          approverId: who.id,
          idempotencyKey: key,
          fingerprint,
          piiRef,
          expandedSections: body.expanded_sections ?? 0,
          outcome,
          subject: EVT_APPROVAL_DECIDED,
          envelope,
        },
        async (decided, tx) => {
          const payload = hasContent
            ? { edited_payload: body.edited_payload, ...(body.reason !== undefined ? { reason: body.reason } : {}) }
            : undefined;
          await deps.audit.append({
            actor: { kind: 'human', id: who.id },
            action: 'inbox.approval.decided',
            meta: {
              approval_id: decided.id,
              intent_id: decided.intentId,
              decision: body.decision,
              zone: decided.zone,
              ...(decided.controlItem ? { control_item: true } : {}),
              ...(decided.auditSample ? { audit_sample: true } : {}),
            },
            ...(payload !== undefined ? { payload } : {}),
            ...(piiRef ? { piiRef } : {}),
          }, tx === undefined ? undefined : { tx });
          // Kazde uzycie delegacji zostawia osobny wpis audytu (w tej samej transakcji co decyzja).
          if (delegated) {
            for (const delegationId of delegated.delegationIds) {
              await deps.audit.append({
                actor: { kind: 'human', id: who.id },
                action: 'inbox.delegation.used',
                meta: { action_id: delegationId, approval_id: decided.id, subject_id: delegated.fromPersonId, zone: decided.zone },
              }, tx === undefined ? undefined : { tx });
            }
          }
        },
      );

      switch (result.kind) {
        case 'not_found':
          return send(reply, createError({ code: 'NOT_FOUND', message: 'Nie znaleziono pozycji inboxu.', correlation_id: cid }));
        case 'idempotency_conflict':
          return send(
            reply,
            createError({ code: 'IDEMPOTENCY_CONFLICT', message: 'Ten Idempotency-Key użyto z innym ciałem żądania.', correlation_id: cid }),
          );
        case 'already_decided':
          return send(reply, createError({ code: 'CONFLICT', message: 'Pozycja została już rozstrzygnięta.', correlation_id: cid }));
        case 'ok': {
          const res: { id: string; status: InboxRecord['status']; decision: DecisionKind; replayed: boolean } = {
            id: result.record.id,
            status: result.record.status,
            decision: body.decision,
            replayed: result.replayed,
          };
          return reply.code(200).send(res);
        }
      }
    } catch {
      return send(reply, createError({ code: 'INTERNAL', message: 'Nie udało się zapisać decyzji.', correlation_id: cid }));
    }
  });
}
