// Trasa POST /api/v1/webhooks-in/:route (K2). Bez uwierzytelniania sesją: autentyczność daje podpis weryfikatora.
import type { FastifyInstance } from 'fastify';
import { processInbound, type InboundDeps, type InboundWebhookRegistry, DEFAULT_MAX_BODY_BYTES } from './handler.js';

type Env = Record<string, string | undefined>;
/** Modul domyslnie WYLACZONY: tylko jawne ACOS_WEBHOOKS_IN_ENABLED=1. */
export const isInboundWebhooksEnabled = (env: Env): boolean => env['ACOS_WEBHOOKS_IN_ENABLED'] === '1';

export function registerInboundWebhookRoutes(
  app: FastifyInstance,
  deps: { registry: InboundWebhookRegistry; handlerDeps: InboundDeps; maxBodyBytes?: number } | undefined,
): void {
  // Enkapsulacja: parser surowego ciała dotyczy tylko tej wtyczki.
  void app.register(async (scope) => {
    if (!deps) {
      scope.removeAllContentTypeParsers();
      scope.addContentTypeParser('*', { parseAs: 'buffer' }, (_req, body, done) => done(null, body));
      scope.all('/api/v1/webhooks-in/*', async (_req, reply) => reply.code(404).send({ ok: false, code: 'WEBHOOKS_IN_DISABLED' }));
      return;
    }
    const limit = deps.maxBodyBytes ?? DEFAULT_MAX_BODY_BYTES;
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser('*', { parseAs: 'buffer', bodyLimit: limit }, (_req, body, done) => done(null, body));
    const handle = async (route: string, headers: Record<string, unknown>, body: Buffer, reply: import('fastify').FastifyReply) => {
      const cfg = deps.registry.get(route);
      const out = await processInbound(deps.handlerDeps, cfg, headers as never, body);
      if (out.status === 200 && cfg?.okText) return reply.code(200).type('text/plain; charset=utf-8').send(cfg.okText);
      return reply.code(out.status).send(out.body);
    };
    scope.post<{ Params: { '*': string } }>('/api/v1/webhooks-in/*', { bodyLimit: limit }, async (req, reply) => {
      const body = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
      return handle(req.params['*'], req.headers, body, reply);
    });
    // GET tylko dla tras jawnie oznaczonych acceptGet (np. SMSAPI DLR): query string = surowe cialo.
    scope.get<{ Params: { '*': string } }>('/api/v1/webhooks-in/*', async (req, reply) => {
      const route = req.params['*'];
      if (!deps.registry.get(route)?.acceptGet) return reply.code(405).send({ ok: false, code: 'METHOD_NOT_ALLOWED' });
      const q = req.raw.url?.split('?')[1] ?? '';
      return handle(route, req.headers, Buffer.from(q, 'utf8'), reply);
    });
  });
}
