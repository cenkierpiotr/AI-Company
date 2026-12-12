import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { validateMeta } from '../../src/audit/meta.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FeatureSettingsService } from '../../src/settings/feature-service.js';
import { registerFeatureSettingsRoutes, type FeatureRouteIdentity } from '../../src/settings/feature-routes.js';
import { InMemoryFeatureStore, type FeatureSettingsStore } from '../../src/settings/feature-store.js';
import { FEATURE_KEYS, parseFeatureInput } from '../../src/settings/features.js';

const ADMIN = '11111111-1111-4111-8111-111111111111';

function setup(ttlMs = 30_000) {
  const store = new InMemoryFeatureStore();
  const audit = new FakeAuditSink();
  let now = 1_000_000;
  const svc = new FeatureSettingsService(store, audit, new FakeClock(new Date('2026-12-09T10:00:00Z')), { ttlMs, nowMs: () => now });
  return { store, audit, svc, advance: (ms: number) => (now += ms) };
}

describe('rejestr i walidacja', () => {
  it('zna auto_accreditation, alert_email, offsite_backup, approval_policies', () => {
    expect([...FEATURE_KEYS]).toEqual(['auto_accreditation', 'alert_email', 'offsite_backup', 'approval_policies']);
  });
  it('wlaczenie alert_email wymaga adresu i hosta, wylaczenie dopuszcza konfiguracje czesciowa', () => {
    expect(parseFeatureInput('alert_email', { enabled: true, config: {} }).ok).toBe(false);
    expect(parseFeatureInput('alert_email', { enabled: true, config: { address: 'a@b.pl', smtp_host: 'smtp.x.pl:587' } }).ok).toBe(true);
    expect(parseFeatureInput('alert_email', { enabled: false }).ok).toBe(true);
    expect(parseFeatureInput('alert_email', { enabled: false, config: { address: 'a@b.pl' } }).ok).toBe(true);
  });
  it('odrzuca zly e-mail, wstrzykniecie w host, nieznane pola i nie-boolean enabled', () => {
    expect(parseFeatureInput('alert_email', { enabled: true, config: { address: 'a b@c.pl', smtp_host: 'h' } }).ok).toBe(false);
    expect(parseFeatureInput('alert_email', { enabled: true, config: { address: 'a@b.pl', smtp_host: "h'; rm" } }).ok).toBe(false);
    expect(parseFeatureInput('alert_email', { enabled: true, config: { address: 'a@b.pl', smtp_host: 'h', extra: 1 } }).ok).toBe(false);
    expect(parseFeatureInput('auto_accreditation', { enabled: 'tak' }).ok).toBe(false);
    expect(parseFeatureInput('auto_accreditation', { enabled: true, config: { x: 1 } }).ok).toBe(false);
  });
  it('offsite_backup: remote w formacie nazwa:sciezka', () => {
    expect(parseFeatureInput('offsite_backup', { enabled: true, config: { remote: 's3acos:bucket/acos' } }).ok).toBe(true);
    expect(parseFeatureInput('offsite_backup', { enabled: true, config: { remote: 'bez-dwukropka' } }).ok).toBe(false);
  });
});

describe('FeatureSettingsService', () => {
  it('domyslnie WSZYSTKIE OFF (brak wiersza)', async () => {
    const { svc } = setup();
    for (const k of FEATURE_KEYS) expect(await svc.isEnabled(k)).toBe(false);
    const list = await svc.list();
    expect(list).toHaveLength(FEATURE_KEYS.length);
    expect(list.every((f) => f.enabled === false && f.updated_at === null)).toBe(true);
  });

  it('set wlacza, audytuje (meta bez konfiguracji, config w payload) i uniewaznia cache', async () => {
    const { svc, audit } = setup();
    expect(await svc.isEnabled('alert_email')).toBe(false);
    await svc.set('alert_email', { enabled: true, config: { address: 'a@b.pl', smtp_host: 'smtp.x.pl:587' } }, ADMIN);
    expect(await svc.isEnabled('alert_email')).toBe(true);
    expect(await svc.getConfig('alert_email')).toMatchObject({ address: 'a@b.pl' });
    expect(audit.entries).toHaveLength(1);
    const e = audit.entries[0]!;
    expect(e).toMatchObject({ action: 'settings.feature.changed', actor: { kind: 'human', id: ADMIN }, meta: { target_id: 'alert_email', enabled: true, was_active: false } });
    expect(JSON.stringify(e.meta)).not.toContain('a@b.pl');
    expect(() => validateMeta(e.meta)).not.toThrow();
  });

  it('cache: zmiana w store jest widoczna dopiero po TTL', async () => {
    const { svc, store, advance } = setup(30_000);
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
    await store.save({ key: 'auto_accreditation', enabled: true, config: {}, updatedBy: ADMIN, at: new Date() });
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
    advance(31_000);
    expect(await svc.isEnabled('auto_accreditation')).toBe(true);
  });

  it('blad odczytu = OFF (fail closed)', async () => {
    const broken: FeatureSettingsStore = {
      get: async () => { throw new Error('db down'); },
      list: async () => [],
      save: async () => undefined,
    };
    const svc = new FeatureSettingsService(broken, new FakeAuditSink(), new FakeClock(new Date()));
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
  });
});

async function app(role: FeatureRouteIdentity['role'] | null) {
  const s = setup();
  const a = Fastify();
  registerFeatureSettingsRoutes(a, { service: s.svc, authenticate: async () => (role ? { id: ADMIN, role } : undefined) });
  await a.ready();
  return { ...s, a };
}

describe('API /api/settings/features', () => {
  it('401 bez uwierzytelnienia, 403 dla nie-admina (GET i PUT), brak zapisu i audytu', async () => {
    const none = await app(null);
    expect((await none.a.inject({ method: 'GET', url: '/api/settings/features' })).statusCode).toBe(401);
    for (const role of ['viewer', 'approver', 'compliance'] as const) {
      const x = await app(role);
      expect((await x.a.inject({ method: 'GET', url: '/api/settings/features' })).statusCode).toBe(403);
      const put = await x.a.inject({ method: 'PUT', url: '/api/settings/features/auto_accreditation', payload: { enabled: true } });
      expect(put.statusCode).toBe(403);
      expect(await x.svc.isEnabled('auto_accreditation')).toBe(false);
      expect(x.audit.entries).toHaveLength(0);
    }
  });

  it('GET dla admina: wszystkie klucze, domyslnie OFF', async () => {
    const { a } = await app('admin');
    const r = await a.inject({ method: 'GET', url: '/api/settings/features' });
    expect(r.statusCode).toBe(200);
    const body = r.json() as { features: Array<{ key: string; enabled: boolean }> };
    expect(body.features.map((f) => f.key)).toEqual([...FEATURE_KEYS]);
    expect(body.features.every((f) => f.enabled === false)).toBe(true);
  });

  it('PUT nieznany klucz = 400', async () => {
    const { a, audit } = await app('admin');
    const r = await a.inject({ method: 'PUT', url: '/api/settings/features/nie_ma_takiego', payload: { enabled: true } });
    expect(r.statusCode).toBe(400);
    expect(audit.entries).toHaveLength(0);
  });

  it('PUT niepoprawny config = 400 z field_errors, bez zapisu', async () => {
    const { a, svc, audit } = await app('admin');
    const r = await a.inject({ method: 'PUT', url: '/api/settings/features/alert_email', payload: { enabled: true, config: { address: 'zly' } } });
    expect(r.statusCode).toBe(400);
    expect(JSON.stringify(r.json())).toContain('config.address');
    expect(await svc.isEnabled('alert_email')).toBe(false);
    expect(audit.entries).toHaveLength(0);
  });

  it('PUT poprawny: 200, stan zapisany, audyt settings.feature.changed', async () => {
    const { a, svc, audit } = await app('admin');
    const r = await a.inject({ method: 'PUT', url: '/api/settings/features/auto_accreditation', payload: { enabled: true } });
    expect(r.statusCode).toBe(200);
    expect(await svc.isEnabled('auto_accreditation')).toBe(true);
    expect(audit.entries.map((e) => e.action)).toEqual(['settings.feature.changed']);
    const off = await a.inject({ method: 'PUT', url: '/api/settings/features/auto_accreditation', payload: { enabled: false } });
    expect(off.statusCode).toBe(200);
    expect(await svc.isEnabled('auto_accreditation')).toBe(false);
    expect(audit.entries[1]?.meta).toMatchObject({ enabled: false, was_active: true });
  });
});
