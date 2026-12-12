import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { checkWebhookUrl, parseAllowedHosts } from '../../src/webhooks/allowlist.js';
import { registerWebhookRoutes } from '../../src/webhooks/routes.js';
import { WebhookService, type WebhookConfig } from '../../src/webhooks/service.js';
import { deriveSecret, signPayload, verifySignature } from '../../src/webhooks/signing.js';
import { InMemoryWebhookStore } from '../../src/webhooks/store.js';
import { FakeWebhookTransport, FetchWebhookTransport } from '../../src/webhooks/transport.js';
import { eventMatches } from '../../src/webhooks/types.js';
import { WebhookRunLoop, createWebhooks } from '../../src/webhooks/wire.js';

const KEY = 'k'.repeat(40);
const A: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const B: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000009001' };
const URL1 = 'https://hooks.partner.example/in/acos';

function setup(cfg: Partial<WebhookConfig> = {}) {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryWebhookStore();
  const audit = new FakeAuditSink();
  const transport = new FakeWebhookTransport();
  let n = 0;
  const config: WebhookConfig = { mode: 'live', allowedHosts: ['hooks.partner.example'], signingKey: KEY, ...cfg };
  const svc = new WebhookService({ clock, store, audit, transport, config, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, audit, transport, svc };
}
async function activeSub(s: ReturnType<typeof setup>, event = 'invoice.*') {
  const { subscription, secret } = await s.svc.subscribe({ event, url: URL1 }, A);
  await s.svc.activate(subscription.id, B);
  return { id: subscription.id, secret: secret! };
}

describe('allowlista hostow', () => {
  it('domyslnie pusta: nic nie przechodzi', () => {
    expect(parseAllowedHosts({})).toEqual([]);
    expect(checkWebhookUrl(URL1, [])).toEqual({ ok: false, reason: 'HOST_NOT_ALLOWED' });
  });
  it('dokladny host i wildcard subdomen (bez samej domeny)', () => {
    const al = parseAllowedHosts({ ACOS_WEBHOOK_ALLOWED_HOSTS: ' Hooks.Partner.Example , *.corp.example ' });
    expect(checkWebhookUrl(URL1, al).ok).toBe(true);
    expect(checkWebhookUrl('https://a.corp.example/x', al).ok).toBe(true);
    expect(checkWebhookUrl('https://corp.example/x', al)).toMatchObject({ ok: false });
    expect(checkWebhookUrl('https://evilcorp.example/x', al)).toMatchObject({ ok: false });
    expect(checkWebhookUrl('https://hooks.partner.example.evil.com/x', al)).toMatchObject({ ok: false });
  });
  it('odrzuca http, dane logowania, port, hosty prywatne i literaly IP nawet z allowlisty', () => {
    const al = ['localhost', '10.0.0.5', '127.0.0.1', 'hooks.partner.example'];
    expect(checkWebhookUrl('http://hooks.partner.example/x', al)).toMatchObject({ reason: 'NOT_HTTPS' });
    expect(checkWebhookUrl('https://u:p@hooks.partner.example/x', al)).toMatchObject({ reason: 'CREDENTIALS_IN_URL' });
    expect(checkWebhookUrl('https://hooks.partner.example:8443/x', al)).toMatchObject({ reason: 'INVALID_URL' });
    expect(checkWebhookUrl('https://localhost/x', al)).toMatchObject({ reason: 'PRIVATE_HOST' });
    expect(checkWebhookUrl('https://10.0.0.5/x', al)).toMatchObject({ reason: 'PRIVATE_HOST' });
    expect(checkWebhookUrl('https://127.0.0.1/x', al)).toMatchObject({ reason: 'PRIVATE_HOST' });
    expect(checkWebhookUrl('https://[::1]/x', ['[::1]'])).toMatchObject({ reason: 'PRIVATE_HOST' });
    expect(checkWebhookUrl('nie url', al)).toMatchObject({ reason: 'INVALID_URL' });
  });
});

describe('podpis HMAC i replay', () => {
  const secret = deriveSecret(KEY, 'sub-1');
  const body = '{"a":1}';
  it('poprawny podpis przechodzi; zmiana ciala, sekretu, timestampu nie', () => {
    const sig = signPayload(secret, 1000, body);
    const ok = { secret, timestamp: '1000', signature: sig, body, nowSec: 1100 };
    expect(verifySignature(ok)).toBe(true);
    expect(verifySignature({ ...ok, body: '{"a":2}' })).toBe(false);
    expect(verifySignature({ ...ok, secret: deriveSecret(KEY, 'sub-2') })).toBe(false);
    expect(verifySignature({ ...ok, timestamp: '1001' })).toBe(false);
    expect(verifySignature({ ...ok, signature: 'v1=zle' })).toBe(false);
  });
  it('replay po tolerancji odrzucony (rowniez zegar w przod)', () => {
    const sig = signPayload(secret, 1000, body);
    expect(verifySignature({ secret, timestamp: '1000', signature: sig, body, nowSec: 1000 + 301 })).toBe(false);
    expect(verifySignature({ secret, timestamp: '1000', signature: sig, body, nowSec: 1000 - 301 })).toBe(false);
    expect(verifySignature({ secret, timestamp: 'abc', signature: sig, body, nowSec: 1000 })).toBe(false);
  });
  it('sekret zalezy od subskrypcji i klucza', () => {
    expect(secret).toMatch(/^whsec_[0-9a-f]{64}$/);
    expect(deriveSecret('x'.repeat(40), 'sub-1')).not.toBe(secret);
  });
});

describe('dopasowanie zdarzen', () => {
  it('dokladne, wildcard, gwiazdka', () => {
    expect(eventMatches('invoice.created', 'invoice.created')).toBe(true);
    expect(eventMatches('invoice.*', 'invoice.paid')).toBe(true);
    expect(eventMatches('invoice.*', 'invoices.paid')).toBe(false);
    expect(eventMatches('*', 'x.y')).toBe(true);
    expect(eventMatches('invoice.created', 'invoice.paid')).toBe(false);
  });
});

describe('subskrypcje', () => {
  it('rejestracja pending z sekretem raz; duplikat nie tworzy drugiej ani nie zwraca sekretu', async () => {
    const s = setup();
    const r = await s.svc.subscribe({ event: 'invoice.created', url: URL1 }, A);
    expect(r.subscription.status).toBe('pending');
    expect(r.secret).toBe(deriveSecret(KEY, r.subscription.id));
    const dup = await s.svc.subscribe({ event: 'invoice.created', url: URL1 }, A);
    expect(dup).toMatchObject({ created: false, secret: null });
    expect(s.store.subs.size).toBe(1);
  });
  it('agent nie rejestruje ani nie aktywuje; autor nie aktywuje wlasnej; audyt bez URL i sekretu', async () => {
    const s = setup();
    await expect(s.svc.subscribe({ event: 'a.b', url: URL1 }, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    const { subscription, secret } = await s.svc.subscribe({ event: 'a.b', url: URL1 }, A);
    await expect(s.svc.activate(subscription.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.activate(subscription.id, A)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.activate(subscription.id, B);
    await expect(s.svc.activate(subscription.id, B)).rejects.toMatchObject({ code: 'CONFLICT' });
    const dump = JSON.stringify(s.audit.entries);
    expect(dump).not.toContain(secret!);
    expect(dump).not.toContain('/in/acos');
    expect(s.audit.entries.map((e) => e.action)).toEqual(['webhook.subscription.created', 'webhook.subscription.activated']);
  });
  it('host spoza allowlisty i brak klucza podpisu: odrzucone z audytem', async () => {
    const s = setup({ allowedHosts: [] });
    await expect(s.svc.subscribe({ event: 'a.b', url: URL1 }, A)).rejects.toMatchObject({ code: 'INVALID' });
    expect(s.audit.entries[0]).toMatchObject({ action: 'webhook.subscription.rejected', meta: { reason_code: 'HOST_NOT_ALLOWED' } });
    const t = setup({ signingKey: undefined });
    await expect(t.svc.subscribe({ event: 'a.b', url: URL1 }, A)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zle zdarzenie: INVALID', async () => {
    const s = setup();
    await expect(s.svc.subscribe({ event: 'Zle Zdarzenie', url: URL1 }, A)).rejects.toMatchObject({ code: 'INVALID' });
  });
});

describe('tryb draft: nic nie wychodzi', () => {
  it('emit zapisuje szkice, runDue nie wola transportu', async () => {
    const s = setup({ mode: 'draft' });
    await activeSub(s);
    expect(await s.svc.emit('invoice.created', 'ev-1', { n: 1 })).toEqual({ created: 1, mode: 'draft' });
    const [d] = await s.svc.listDeliveries('draft');
    expect(d).toBeDefined();
    expect(await s.svc.runDue()).toMatchObject({ skipped: 'draft_mode', delivered: 0 });
    expect(s.transport.sent).toHaveLength(0);
    await expect(s.svc.release(d!.id, B)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('pending (niezatwierdzona) subskrypcja nie dostaje dostaw nawet w live', async () => {
    const s = setup();
    await s.svc.subscribe({ event: 'invoice.*', url: URL1 }, A);
    expect((await s.svc.emit('invoice.created', 'ev-1', {})).created).toBe(0);
  });
  it('live bez klucza podpisu: brak wysylki', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    const noKey = new WebhookService({ clock: s.clock, store: s.store, audit: s.audit, transport: s.transport, config: { mode: 'live', allowedHosts: ['hooks.partner.example'] } });
    expect(await noKey.runDue()).toMatchObject({ skipped: 'no_signing_key' });
    expect(s.transport.sent).toHaveLength(0);
  });
  it('zwolnienie szkicu: tylko czlowiek w live, potem wysylka', async () => {
    const s = setup({ mode: 'draft' });
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    const live = new WebhookService({ clock: s.clock, store: s.store, audit: s.audit, transport: s.transport, config: { mode: 'live', allowedHosts: ['hooks.partner.example'], signingKey: KEY } });
    const [d] = await live.listDeliveries('draft');
    await expect(live.release(d!.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await live.release(d!.id, B);
    expect(await live.runDue()).toMatchObject({ delivered: 1 });
  });
});

describe('etykieta AI w kopercie webhooka (art. 50 AI Act)', () => {
  it('aiGenerated oznacza kopere; domyslnie bez znacznika', async () => {
    const s = setup({ mode: 'draft' });
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-ai', { n: 1 }, undefined, { aiGenerated: true });
    await s.svc.emit('invoice.created', 'ev-plain', { n: 2 });
    const bodies = (await s.svc.listDeliveries('draft')).map((d) => JSON.parse(d.body) as Record<string, unknown>);
    const ai = bodies.find((b) => b['id'] === 'ev-ai');
    const plain = bodies.find((b) => b['id'] === 'ev-plain');
    expect(ai).toMatchObject({ ai_generated: true, ai_label: 'Treść wygenerowana przez system AI', data: { n: 1 } });
    expect(plain?.['ai_generated']).toBeUndefined();
  });
});

describe('dostawa live, retry, DLQ', () => {
  it('wysyla podpisany webhook; odbiorca weryfikuje; idempotencja po eventId', async () => {
    const s = setup();
    const { secret } = await activeSub(s);
    expect((await s.svc.emit('invoice.created', 'ev-1', { total: 10 })).created).toBe(1);
    expect((await s.svc.emit('invoice.created', 'ev-1', { total: 10 })).created).toBe(0);
    expect(await s.svc.runDue()).toMatchObject({ delivered: 1, retried: 0, dead: 0 });
    const sent = s.transport.sent[0]!;
    expect(sent.url).toBe(URL1);
    expect(verifySignature({ secret, timestamp: sent.headers['x-acos-timestamp']!, signature: sent.headers['x-acos-signature']!, body: sent.body, nowSec: Math.floor(s.clock.nowMs() / 1000) })).toBe(true);
    expect(sent.headers['x-acos-event']).toBe('invoice.created');
    expect(JSON.parse(sent.body)).toMatchObject({ id: 'ev-1', event: 'invoice.created', data: { total: 10 } });
    expect(JSON.stringify(s.audit.entries)).not.toContain('"total"');
  });
  it('5xx: backoff wykladniczy, kolejna proba z nowym znacznikiem czasu, potem sukces', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    s.transport.script.push(503, new Error('timeout'));
    expect(await s.svc.runDue()).toMatchObject({ retried: 1 });
    expect(await s.svc.runDue()).toMatchObject({ retried: 0, delivered: 0 }); // jeszcze nie wymagalne
    s.clock.advance(30_000);
    expect(await s.svc.runDue()).toMatchObject({ retried: 1 });
    const [d] = await s.svc.listDeliveries('queued');
    expect(d!.attempts).toBe(2);
    expect(Date.parse(d!.nextAttemptAt) - s.clock.nowMs()).toBe(60_000);
    s.clock.advance(60_000);
    expect(await s.svc.runDue()).toMatchObject({ delivered: 1 });
    const ts = s.transport.sent.map((x) => x.headers['x-acos-timestamp']);
    expect(new Set(ts).size).toBe(3);
  });
  it('wyczerpanie prob: DLQ z audytem; requeue przez czlowieka', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    s.transport.script.push(500, 500, 500, 500, 500, 500);
    let dead = 0;
    for (let i = 0; i < 6; i++) {
      dead += (await s.svc.runDue()).dead;
      s.clock.advance(3_600_000);
    }
    expect(dead).toBe(1);
    const [d] = await s.svc.listDeliveries('dead');
    expect(d).toMatchObject({ attempts: 6, lastError: 'HTTP_500' });
    expect(s.audit.entries.some((e) => e.action === 'webhook.delivery.dead')).toBe(true);
    await expect(s.svc.requeueDead(d!.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await s.svc.requeueDead(d!.id, B);
    expect(await s.svc.runDue()).toMatchObject({ delivered: 1 });
  });
  it('4xx (poza 408/429) to trwaly blad: od razu DLQ; 429 ponawiany', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    await s.svc.emit('invoice.created', 'ev-2', {});
    s.transport.script.push(410, 429);
    const r = await s.svc.runDue();
    expect(r).toMatchObject({ dead: 1, retried: 1 });
  });
  it('zmiana allowlisty po rejestracji: dostawa trafia do DLQ bez wysylki', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    const strict = new WebhookService({ clock: s.clock, store: s.store, audit: s.audit, transport: s.transport, config: { mode: 'live', allowedHosts: [], signingKey: KEY } });
    expect(await strict.runDue()).toMatchObject({ dead: 1 });
    expect(s.transport.sent).toHaveLength(0);
    expect((await strict.listDeliveries('dead'))[0]!.lastError).toBe('HOST_NOT_ALLOWED');
  });
  it('wylaczona subskrypcja: dostawa do DLQ', async () => {
    const s = setup();
    const { id } = await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    await s.svc.disable(id, B);
    expect(await s.svc.runDue()).toMatchObject({ dead: 1 });
    expect(s.transport.sent).toHaveLength(0);
  });
});

describe('FetchWebhookTransport (fetch podstawiony, bez sieci)', () => {
  it('manual redirect, timeout, zwraca status', async () => {
    let seen: { redirect?: string; hasSignal?: boolean } = {};
    const t = new FetchWebhookTransport({ fetchImpl: async (_u, init) => {
      seen = { redirect: init.redirect, hasSignal: init.signal instanceof AbortSignal };
      return { status: 302 };
    } });
    expect(await t.post(URL1, {}, '{}')).toEqual({ status: 302 });
    expect(seen).toEqual({ redirect: 'manual', hasSignal: true });
  });
});

describe('FetchWebhookTransport: SSRF po DNS (pin)', () => {
  const pinned = (calls: string[]) => async (_u: URL, _i: RequestInit, addr: string): Promise<Response> => {
    calls.push(addr);
    return new Response(null, { status: 204 });
  };
  it('host rozwiazujacy sie do adresu prywatnego/loopback/metadata jest blokowany, bez wysylki', async () => {
    for (const addr of ['10.0.0.5', '127.0.0.1', '169.254.169.254', '100.64.0.1', '::1']) {
      const calls: string[] = [];
      const t = new FetchWebhookTransport({ resolver: async () => [addr], pinnedFetch: pinned(calls) });
      await expect(t.post(URL1, {}, '{}')).rejects.toThrow(/ssrf_blocked/);
      expect(calls).toEqual([]);
    }
  });
  it('jeden zly adres wsrod wielu odrzuca calosc; dobry adres jest pinowany', async () => {
    const calls: string[] = [];
    const bad = new FetchWebhookTransport({ resolver: async () => ['93.184.216.34', '10.1.1.1'], pinnedFetch: pinned(calls) });
    await expect(bad.post(URL1, {}, '{}')).rejects.toThrow(/ssrf_blocked/);
    const ok = new FetchWebhookTransport({ resolver: async () => ['93.184.216.34'], pinnedFetch: pinned(calls) });
    expect(await ok.post(URL1, {}, '{}')).toEqual({ status: 204 });
    expect(calls).toEqual(['93.184.216.34']);
  });
});

describe('claim i petla schedulera', () => {
  it('dwa rownolegle runDue nie wysylaja tej samej dostawy dwa razy', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    const [a, b] = await Promise.all([s.svc.runDue(), s.svc.runDue()]);
    expect(a.delivered + b.delivered).toBe(1);
    expect(s.transport.sent).toHaveLength(1);
  });
  it('claim jest leasingiem: dostawa w locie nie jest ponownie brana, a po wygasnieciu leasingu tak', async () => {
    const s = setup();
    await activeSub(s);
    await s.svc.emit('invoice.created', 'ev-1', {});
    const now = s.clock.now().toISOString();
    const lease = new Date(s.clock.nowMs() + 300_000).toISOString();
    expect(await s.store.claimDue(now, lease, 10)).toHaveLength(1);
    expect(await s.store.claimDue(now, lease, 10)).toHaveLength(0);
    expect(await s.store.claimDue(new Date(s.clock.nowMs() + 300_001).toISOString(), lease, 10)).toHaveLength(1);
  });
  it('WebhookRunLoop: brak nakladania przebiegow, blad trafia do onError', async () => {
    let release!: () => void;
    let calls = 0;
    const loop = new WebhookRunLoop({ runDue: () => { calls++; return new Promise<void>((r) => { release = r; }); } });
    const first = loop.tick();
    expect(await loop.tick()).toBe('overlap');
    release();
    expect(await first).toBe('ran');
    const errs: unknown[] = [];
    const bad = new WebhookRunLoop({ runDue: async () => { throw new Error('x'); } }, (e) => errs.push(e));
    expect(await bad.tick()).toBe('error');
    expect(errs).toHaveLength(1);
    expect(calls).toBe(1);
  });
});

describe('wire i trasy', () => {
  it('modul domyslnie wylaczony; draft jako tryb domyslny; za krotki klucz = brak podpisu', () => {
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date('2026-12-06T10:00:00Z')), audit: new FakeAuditSink() };
    expect(createWebhooks({ ...base, env: {} })).toBeUndefined();
    const on = createWebhooks({ ...base, env: { ACOS_WEBHOOKS_ENABLED: '1', ACOS_WEBHOOK_SIGNING_KEY: 'krotki' } })!;
    expect(on.service.status()).toEqual({ mode: 'draft', allowedHostsCount: 0, signingKeyConfigured: false });
  });

  const IDS = { admin: { id: A.id, role: 'admin' as const }, other: { id: B.id, role: 'approver' as const } };
  async function app(role: keyof typeof IDS | null, svc?: WebhookService) {
    const f = Fastify();
    registerWebhookRoutes(f, { ...(svc ? { service: svc } : {}), authenticate: async () => (role ? IDS[role] : undefined) });
    await f.ready();
    return f;
  }
  it('401 bez uwierzytelnienia, 403 dla nie-admina, 409 gdy modul wylaczony', async () => {
    const s = setup();
    expect((await (await app(null, s.svc)).inject({ method: 'GET', url: '/api/v1/webhooks/status' })).statusCode).toBe(401);
    expect((await (await app('other', s.svc)).inject({ method: 'GET', url: '/api/v1/webhooks/status' })).statusCode).toBe(403);
    const off = await (await app('admin')).inject({ method: 'GET', url: '/api/v1/webhooks/status' });
    expect(off.statusCode).toBe(409);
    expect(off.json()).toMatchObject({ code: 'WEBHOOKS_DISABLED' });
  });
  it('admin: rejestracja, lista; ladunek nie jest zwracany w liscie dostaw', async () => {
    const s = setup();
    const f = await app('admin', s.svc);
    const r = await f.inject({ method: 'POST', url: '/api/v1/webhooks/subscriptions', payload: { event: 'invoice.*', url: URL1 } });
    expect(r.statusCode).toBe(200);
    expect(r.json().secret).toMatch(/^whsec_/);
    const bad = await f.inject({ method: 'POST', url: '/api/v1/webhooks/subscriptions', payload: { event: 'invoice.*', url: 'https://evil.example/x' } });
    expect(bad.statusCode).toBe(400);
    // autor nie aktywuje wlasnej (admin A = autor)
    const act = await f.inject({ method: 'POST', url: '/api/v1/webhooks/subscriptions/activate', payload: { id: r.json().subscription.id } });
    expect(act.statusCode).toBe(403);
    await s.svc.activate(r.json().subscription.id, B);
    await s.svc.emit('invoice.created', 'ev-1', { secret_business: 'x' });
    const list = await f.inject({ method: 'GET', url: '/api/v1/webhooks/deliveries?status=draft' });
    expect(list.statusCode).toBe(200);
    expect(JSON.stringify(list.json())).not.toContain('secret_business');
    expect((await f.inject({ method: 'GET', url: '/api/v1/webhooks/deliveries?status=zly' })).statusCode).toBe(400);
  });
});

describe('migracja 0450', () => {
  it('odbiera DELETE/TRUNCATE i nie przechowuje sekretu', () => {
    const sql = readFileSync(resolve(__dirname, '../../../../packages/db/migrations/0450_webhooks.sql'), 'utf8');
    expect(sql).toMatch(/REVOKE DELETE, TRUNCATE ON webhook_subscriptions, webhook_deliveries FROM app_rw/);
    expect(sql).not.toMatch(/secret\s+text/i);
  });
});
