import type { FastifyInstance, FastifyRequest } from 'fastify';
import { DomainError } from '../w53-common/errors.js';
import { registerModuleRoutes, str, type Identity } from '../w53-common/routes.js';
import type { WebhookService } from './service.js';
import type { DeliveryStatus } from './types.js';

export interface WebhookRouteDeps {
  /** undefined = modul wylaczony (ACOS_WEBHOOKS_ENABLED != 1). */
  service?: Pick<WebhookService, 'status' | 'subscribe' | 'activate' | 'disable' | 'release' | 'requeueDead' | 'runDue' | 'listSubscriptions' | 'listDeliveries'>;
  authenticate(req: FastifyRequest): Promise<Identity | undefined>;
}
type Svc = NonNullable<WebhookRouteDeps['service']>;

const STATUSES: readonly string[] = ['draft', 'queued', 'delivered', 'dead'];

/** Trasy /api/v1/webhooks/*: wylacznie rola admin (inne role dostaja 403); decyzje jako czlowiek. */
export function registerWebhookRoutes(app: FastifyInstance, deps: WebhookRouteDeps): void {
  const need = (v: string | undefined, label: string): string => {
    if (!v) throw new DomainError('INVALID', `Brak pola: ${label}.`);
    return v;
  };
  registerModuleRoutes<Svc>(app, {
    prefix: 'webhooks',
    disabledCode: 'WEBHOOKS_DISABLED',
    service: deps.service,
    // Rola inna niz admin => 'compliance' => wspolna trasa zwraca 403.
    authenticate: async (req) => {
      const who = await deps.authenticate(req);
      return who && who.role !== 'admin' ? { ...who, role: 'compliance' } : who;
    },
    routes: [
      { method: 'get', path: 'status', handler: async ({ svc }) => ({ ok: true, ...svc.status() }) },
      { method: 'post', path: 'subscriptions', handler: async ({ body, human, svc }) => ({ ok: true, ...(await svc.subscribe({ event: str(body, 'event') ?? '', url: str(body, 'url') ?? '' }, human)) }) },
      { method: 'post', path: 'subscriptions/activate', handler: async ({ body, human, svc }) => ({ ok: true, subscription: await svc.activate(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'subscriptions/disable', handler: async ({ body, human, svc }) => ({ ok: true, subscription: await svc.disable(need(str(body, 'id'), 'id'), human) }) },
      { method: 'get', path: 'subscriptions', handler: async ({ svc }) => ({ ok: true, subscriptions: await svc.listSubscriptions() }) },
      { method: 'get', path: 'deliveries', handler: async ({ svc, query }) => {
        const s = str(query, 'status');
        if (s !== undefined && !STATUSES.includes(s)) throw new DomainError('INVALID', 'Status: draft, queued, delivered lub dead.');
        const items = await svc.listDeliveries(s as DeliveryStatus | undefined);
        // Cialo ladunku nie jest zwracane (moze zawierac dane biznesowe).
        return { ok: true, deliveries: items.map((d) => ({ ...d, body: undefined })) };
      } },
      { method: 'post', path: 'deliveries/release', handler: async ({ body, human, svc }) => ({ ok: true, delivery: await svc.release(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'deliveries/requeue', handler: async ({ body, human, svc }) => ({ ok: true, delivery: await svc.requeueDead(need(str(body, 'id'), 'id'), human) }) },
      { method: 'post', path: 'run-due', handler: async ({ svc }) => ({ ok: true, ...(await svc.runDue()) }) },
    ],
  });
}
