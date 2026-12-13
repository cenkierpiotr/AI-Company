import Fastify, { type FastifyInstance } from 'fastify';
import { describe, expect, it } from 'vitest';

/**
 * W3: test auth na WSZYSTKICH trasach rdzenia. Kazda eksportowana funkcja register*Routes jest rejestrowana na
 * czystej instancji Fastify z "glupimi" zaleznosciami (rekurencyjny Proxy), a `authenticate` zwraca undefined
 * (brak uwierzytelnienia). Dla kazdej zarejestrowanej trasy oczekujemy 401/403. Wyjatki publiczne sa jawne
 * i ich liczba jest przypieta: dodanie nowej publicznej trasy wymaga zmiany tego testu.
 */

// Trasy publiczne z uzasadnieniem. Format klucza: "METODA sciezka".
export const PUBLIC_ROUTES: Record<string, string> = {
  'GET /healthz': 'sonda zdrowia orkiestratora (app.ts)',
  'GET /metrics': 'metryki Prometheus; chronione opcjonalnym ACOS_METRICS_TOKEN (exposition.ts)',
  'POST /api/v1/auth/login': 'logowanie (limit prob + throttling w login.ts)',
  'POST /api/v1/auth/logout': 'wylogowanie bez sesji jest idempotentne i nic nie ujawnia',
  'POST /api/v1/whistle/reports': 'anonimowy kanal zglaszania naruszen (whistleblowing), z definicji bez konta',
  'GET /api/v1/whistle/verify/:caseNumber': 'sprawdzenie statusu zgloszenia po numerze sprawy i kluczu zglaszajacego',
  'POST /api/v1/identity-photos/webhook': 'webhook Omniusa, podpis HMAC X-Nexus-Signature',
  'POST /v1/channels/sip/events/:channel': 'webhook SIP, weryfikacja podpisu/IP (telephony/security.ts)',
  'POST /v1/channels/sms/callback/:channel': 'webhook SMS, weryfikacja podpisu (telephony/security.ts)',
};
export const PUBLIC_ROUTES_COUNT = 9;

const NOT_ROUTE_REGISTRARS = new Set([
  'registerSecurityHeaders', 'registerWeb', 'registerMetricsExposition', 'registerPhotoWebhook',
  'registerTelephonyProduction', 'registerTelephonyAdapters', 'registerModuleRoutes', 'registerIngestCompliance',
  'registerChannelTelephonyRoutes', 'registerAuthRoutes',
  // K2: webhooki przychodzace uwierzytelnia podpis dostawcy (weryfikator na surowym ciele), nie sesja; pokrywa je test webhooks/inbound i sms-dlr-routes.
  'registerInboundWebhookRoutes',
]);

function deep(): unknown {
  const fn = function () { /* proxy */ };
  const p: unknown = new Proxy(fn, {
    get: (_t, k) => {
      if (k === 'then') return undefined;
      if (k === Symbol.toPrimitive) return () => '';
      if (typeof k === 'string' && /^authenticate/.test(k)) return async () => undefined;
      return deep();
    },
    apply: () => deep(),
    construct: () => deep() as object,
  });
  return p;
}

type Registrar = (app: FastifyInstance, deps: unknown) => void;
const modules = (import.meta as unknown as { glob: (p: string) => Record<string, () => Promise<Record<string, unknown>>> }).glob('../../src/**/*.ts');

interface Seen { method: string; url: string }

async function collect(): Promise<{ seen: Seen[]; failed: string[] }> {
  const seen: Seen[] = [];
  const failed: string[] = [];
  const done = new Set<unknown>();
  for (const [path, load] of Object.entries(modules)) {
    if (path.endsWith('/src/index.ts') || path.endsWith('/src/compose.ts') || /-cli\.ts$|ksef-run\.ts$/.test(path)) continue;
    const mod = await load();
    for (const [name, fn] of Object.entries(mod)) {
      if (typeof fn !== 'function' || !/^register[A-Za-z]*Route[s]?$/.test(name) || NOT_ROUTE_REGISTRARS.has(name) || done.has(fn)) continue;
      done.add(fn);
      const app = Fastify({ logger: false });
      const local: Seen[] = [];
      app.addHook('onRoute', (r) => {
        for (const m of Array.isArray(r.method) ? r.method : [r.method]) if (m !== 'HEAD' && m !== 'OPTIONS') local.push({ method: m, url: r.url });
      });
      try {
        (fn as Registrar)(app, deep());
        await app.ready();
      } catch (e) {
        failed.push(`${name}: ${e instanceof Error ? e.message : String(e)}`);
      }
      for (const l of local) if (!seen.some((s) => s.method === l.method && s.url === l.url)) seen.push(l);
      // sprawdzenie auth na tej samej instancji
      for (const l of local) {
        const url = l.url.replace(/:[A-Za-z_]+/g, '00000000-0000-4000-8000-000000000000');
        const res = await app.inject({ method: l.method as 'GET', url, ...(l.method === 'GET' || l.method === 'DELETE' ? {} : { payload: {} }) });
        results.push({ key: `${l.method} ${l.url}`, status: res.statusCode, registrar: name });
      }
      await app.close().catch(() => undefined);
    }
  }
  return { seen, failed };
}

const results: Array<{ key: string; status: number; registrar: string }> = [];

describe('auth na wszystkich zarejestrowanych trasach', () => {
  it('każda trasa poza jawną listą publiczną odrzuca żądanie bez uwierzytelnienia (401/403)', async () => {
    const { seen, failed } = await collect();
    expect(seen.length).toBeGreaterThan(100);
    const bad = results.filter((r) => !(r.key in PUBLIC_ROUTES) && r.status !== 401 && r.status !== 403);
    expect(failed).toEqual([]);
    expect(bad.map((b) => `${b.key} -> ${b.status}`)).toEqual([]);
  }, 120_000);

  it('lista wyjątków publicznych nie rośnie bez zmiany testu', () => {
    // Wszystkie wyjątki muszą faktycznie istnieć wśród zarejestrowanych tras (brak martwych wpisów).
    const keys = new Set(results.map((r) => r.key));
    for (const k of Object.keys(PUBLIC_ROUTES)) if (!/^(GET \/healthz|GET \/metrics|POST \/v1\/channels|POST \/api\/v1\/identity-photos|POST \/api\/v1\/auth)/.test(k)) expect(keys.has(k)).toBe(true);
    expect(Object.keys(PUBLIC_ROUTES)).toHaveLength(PUBLIC_ROUTES_COUNT);
    for (const why of Object.values(PUBLIC_ROUTES)) expect(why.length).toBeGreaterThan(10);
  });
});
