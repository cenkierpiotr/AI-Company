import Fastify from 'fastify';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { bootstrapAdmin } from '../src/bootstrap/admin.js';
import { trustProxyWarnings } from '../src/http/trust-proxy-advice.js';
import { buildApp } from '../src/app.js';
import { CoreMetrics, registerMetricsExposition } from '../src/metrics/index.js';
import { IntentDlqForwarder, classifyAdvisory } from '../src/policy/intent-dlq.js';
import { createDnsGuardedFetch } from '../src/safety/ssrf-fetch.js';

const enc = (o: unknown): Uint8Array => new TextEncoder().encode(JSON.stringify(o));

describe('bootstrapAdmin', () => {
  function fakePool(adminCount: number, takenLogin = false) {
    const calls: string[] = [];
    const client = {
      query: async (text: string) => {
        calls.push(text.split(' ').slice(0, 3).join(' '));
        if (text.includes('count(*)')) return { rows: [{ n: adminCount }] };
        if (text.includes('WHERE login')) return { rows: takenLogin ? [{ '?column?': 1 }] : [] };
        if (text.includes('INSERT INTO people')) return { rows: [{ id: 'p1' }] };
        if (text.includes('INSERT INTO user_accounts')) return { rows: [{ id: 'a1' }] };
        return { rows: [] };
      },
      release: () => undefined,
    };
    return { pool: { query: client.query, connect: async () => client }, calls };
  }
  const audit = { entries: [] as unknown[], append: async function (e: unknown) { this.entries.push(e); } };

  it('tworzy admina z haslem jednorazowym i wpisem audytu', async () => {
    const { pool, calls } = fakePool(0);
    const r = await bootstrapAdmin({ pool, audit, hash: async (p) => `h:${p}` }, { login: 'szef', systemActorId: '00000000-0000-4000-8000-000000000001' });
    expect(r.status).toBe('created');
    if (r.status === 'created') expect(r.generatedPassword?.length).toBeGreaterThan(15);
    expect(audit.entries).toHaveLength(1);
    expect(calls).toContain('COMMIT');
  });

  it('jest idempotentny: istniejacy admin = brak zmian', async () => {
    const { pool, calls } = fakePool(1);
    const r = await bootstrapAdmin({ pool, audit, hash: async (p) => p }, { login: 'szef', systemActorId: 'x' });
    expect(r).toEqual({ status: 'exists', adminCount: 1 });
    expect(calls.some((c) => c.startsWith('INSERT'))).toBe(false);
  });

  it('odrzuca slabe haslo i zly login', async () => {
    const { pool } = fakePool(0);
    await expect(bootstrapAdmin({ pool, audit }, { login: 'szef', password: 'krotkie', systemActorId: 'x' })).rejects.toThrow(/12/);
    await expect(bootstrapAdmin({ pool, audit }, { login: 'A B', systemActorId: 'x' })).rejects.toThrow(/login/);
  });

  it('login zajety przez nie-admina konczy sie bledem i ROLLBACK', async () => {
    const { pool, calls } = fakePool(0, true);
    await expect(bootstrapAdmin({ pool, audit, hash: async (p) => p }, { login: 'szef', systemActorId: 'x' })).rejects.toThrow(/zajety/);
    expect(calls).toContain('ROLLBACK');
  });
});

describe('metryki rdzenia', () => {
  it('rejestruje HTTP per szablon trasy i renderuje format Prometheus', async () => {
    const metrics = new CoreMetrics();
    const app = buildApp({
      checks: { postgres: async () => {}, nats: async () => {} },
      httpMetrics: metrics,
      register: (a) => {
        a.get('/x/:id', async () => ({ ok: true }));
        registerMetricsExposition(a, 'sekret-token', [metrics]);
      },
    });
    await app.inject({ method: 'GET', url: '/x/123' });
    const unauth = await app.inject({ method: 'GET', url: '/metrics' });
    expect(unauth.statusCode).toBe(401);
    const ok = await app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer sekret-token' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('acos_http_requests_total{method="GET",route="/x/:id",status="2xx"} 1');
    expect(ok.body).toContain('acos_http_request_duration_seconds_bucket{le="+Inf",method="GET",route="/x/:id"} 1');
    expect(ok.body).not.toContain('123');
  });

  it('bez tokenu trasa /metrics nie istnieje', async () => {
    const app = Fastify();
    expect(registerMetricsExposition(app, undefined, [])).toBe(false);
  });
});

describe('DLQ intencji', () => {
  const mk = (over: { original?: { subject: string; data: Uint8Array } | undefined; fail?: boolean } = {}) => {
    const published: Array<{ subject: string; id: string; body: Record<string, unknown> }> = [];
    const audits: unknown[] = [];
    const metrics = new CoreMetrics();
    const f = new IntentDlqForwarder({
      stream: 'INTENT',
      consumer: 'policy-engine',
      advisories: (async function* () {})(),
      fetchOriginal: async () => ('original' in over ? over.original : { subject: 'intent.agent.x', data: enc({ a: 1 }) }),
      publish: async (subject, data, id) => {
        if (over.fail) throw new Error('nats down');
        published.push({ subject, id, body: JSON.parse(new TextDecoder().decode(data)) as Record<string, unknown> });
      },
      metrics,
      audit: { append: async (e) => void audits.push(e) },
      clock: new FakeClock(new Date('2026-12-07T10:00:00Z')),
      systemActorId: '00000000-0000-4000-8000-000000000001',
      logger: { warn: () => undefined, error: () => undefined },
    });
    return { f, published, audits, metrics };
  };
  const adv = (kind: string, extra: Record<string, unknown> = {}) => ({
    subject: `$JS.EVENT.ADVISORY.CONSUMER.${kind}.INTENT.policy-engine`,
    data: enc({ stream: 'INTENT', consumer: 'policy-engine', stream_seq: 42, deliveries: 5, ...extra }),
  });

  it('klasyfikuje tylko MAX_DELIVERIES i MSG_TERMINATED(max-redeliveries)', () => {
    expect(classifyAdvisory('$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.INTENT.c', {})).toBe('max_deliveries');
    expect(classifyAdvisory('$JS.EVENT.ADVISORY.CONSUMER.MSG_TERMINATED.INTENT.c', { reason: 'max-redeliveries' })).toBe('max_redeliveries');
    expect(classifyAdvisory('$JS.EVENT.ADVISORY.CONSUMER.MSG_TERMINATED.INTENT.c', { reason: 'wrong-subject' })).toBeUndefined();
  });

  it('przekazuje do DLQ z deduplikacja, metryka i audytem', async () => {
    const { f, published, audits, metrics } = mk();
    expect(await f.handle(adv('MAX_DELIVERIES'))).toBe('forwarded');
    expect(published[0]?.subject).toBe('dlq.intent');
    expect(published[0]?.id).toBe('dlq-INTENT-policy-engine-42');
    expect(published[0]?.body['original_subject']).toBe('intent.agent.x');
    expect(metrics.get('acos_intent_dlq_total', { reason: 'max_deliveries' })).toBe(1);
    expect(audits).toHaveLength(1);
  });

  it('brak oryginalu: wpis DLQ z original_missing', async () => {
    const { f, published } = mk({ original: undefined });
    expect(await f.handle(adv('MAX_DELIVERIES'))).toBe('forwarded');
    expect(published[0]?.body['original_missing']).toBe(true);
  });

  it('blad publikacji liczy metryke bledow i nie rzuca', async () => {
    const { f, metrics } = mk({ fail: true });
    expect(await f.handle(adv('MAX_DELIVERIES'))).toBe('error');
    expect(metrics.get('acos_intent_dlq_errors_total')).toBe(1);
  });

  it('ignoruje obce konsumenty i smieci', async () => {
    const { f } = mk();
    expect(await f.handle({ subject: '$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.X.y', data: enc({ stream: 'X', consumer: 'y', stream_seq: 1 }) })).toBe('ignored');
    expect(await f.handle({ subject: 'a', data: new TextEncoder().encode('{nie json') })).toBe('ignored');
  });
});

describe('ACOS_TRUST_PROXY: ostrzezenia', () => {
  it('produkcja bez zmiennej ostrzega, z lista CIDR nie, true ostrzega', () => {
    expect(trustProxyWarnings({ NODE_ENV: 'production' })).toHaveLength(1);
    expect(trustProxyWarnings({ NODE_ENV: 'production', ACOS_BEHIND_PROXY: '0' })).toHaveLength(0);
    expect(trustProxyWarnings({ NODE_ENV: 'production', ACOS_TRUST_PROXY: '10.0.0.0/8' })).toHaveLength(0);
    expect(trustProxyWarnings({ NODE_ENV: 'production', ACOS_TRUST_PROXY: 'true' })).toHaveLength(1);
    expect(trustProxyWarnings({})).toHaveLength(0);
  });
});

describe('SSRF: strazznik DNS', () => {
  const policy = { allowPrivate: false, requireHttpsExternal: true, blockPrivate: true };
  const okFetch = async () => new Response('{}', { status: 200 });

  it('blokuje host rozwiazujacy sie na adres prywatny (CNAME/rebinding)', async () => {
    const f = createDnsGuardedFetch({ policy, resolver: async () => ['10.0.0.7'], pinnedFetch: okFetch });
    await expect(f('https://erp.example.com/x', { method: 'GET', headers: {} })).rejects.toThrow(/ssrf_blocked/);
  });

  it('blokuje gdy choc jeden adres jest zly i gdy brak adresow', async () => {
    const f = createDnsGuardedFetch({ policy, resolver: async () => ['93.184.216.34', '127.0.0.1'], pinnedFetch: okFetch });
    await expect(f('https://erp.example.com/x', { method: 'GET', headers: {} })).rejects.toThrow(/ssrf_blocked/);
    const g = createDnsGuardedFetch({ policy, resolver: async () => [], pinnedFetch: okFetch });
    await expect(g('https://erp.example.com/x', { method: 'GET', headers: {} })).rejects.toThrow(/dns_no_address/);
  });

  it('przepuszcza adres publiczny i przypina polaczenie', async () => {
    let pinned = '';
    const f = createDnsGuardedFetch({
      policy,
      resolver: async () => ['93.184.216.34'],
      pinnedFetch: async (_u, _i, addr) => {
        pinned = addr;
        return new Response('{}', { status: 200 });
      },
    });
    const r = await f('https://erp.example.com/x', { method: 'GET', headers: {} });
    expect(r.ok).toBe(true);
    expect(pinned).toBe('93.184.216.34');
  });

  it('odrzuca http dla polityki bez prywatnych i literal loopback', async () => {
    const f = createDnsGuardedFetch({ policy, resolver: async () => ['93.184.216.34'], pinnedFetch: okFetch });
    await expect(f('http://erp.example.com/x', { method: 'GET', headers: {} })).rejects.toThrow(/https_required/);
    await expect(f('https://127.0.0.1/x', { method: 'GET', headers: {} })).rejects.toThrow(/ssrf_blocked/);
  });
});
