import { describe, expect, it } from 'vitest';
import { enforceRuntimeRole, resolveRuntimeDbConfig, runtimeDbUrl, type RoleQuery } from '../src/db-runtime.js';

const base = { POSTGRES_HOST: 'pg', POSTGRES_DB: 'acos', POSTGRES_USER: 'acos' };
const secrets = (n: string): string => (n === 'ACOS_DB_APP_PASSWORD_FILE' ? 'app pw/@' : 'admin-pw');
const roleDb = (flags: Record<string, boolean>): RoleQuery => ({
  query: async () => ({ rows: [{ rolname: 'x', rolsuper: false, rolcreaterole: false, rolcreatedb: false, rolbypassrls: false, ...flags }] }),
});

describe('resolveRuntimeDbConfig', () => {
  it('z ACOS_DB_APP_USER uzywa loginu aplikacyjnego i jego hasla, nie admina', () => {
    const c = resolveRuntimeDbConfig({ ...base, ACOS_DB_APP_USER: 'acos_app' }, secrets);
    expect(c).toMatchObject({ mode: 'app', user: 'acos_app', password: 'app pw/@' });
    expect(runtimeDbUrl(c)).toBe('postgres://acos_app:app%20pw%2F%40@pg/acos');
  });
  it('bez ACOS_DB_APP_USER dziala tryb legacy (POSTGRES_USER)', () => {
    expect(resolveRuntimeDbConfig(base, secrets)).toMatchObject({ mode: 'legacy', user: 'acos', password: 'admin-pw' });
  });
  it('fail-closed: ACOS_PERSISTENT_STORES=1 bez POSTGRES_HOST daje czytelny blad', () => {
    expect(() => resolveRuntimeDbConfig({ ACOS_PERSISTENT_STORES: '1' }, secrets)).toThrow(/Magazyny trwale wlaczone.*POSTGRES_HOST/);
    expect(() => resolveRuntimeDbConfig({ NODE_ENV: 'production' }, secrets)).toThrow(/Magazyny trwale/);
  });
  it('tryb app nie czyta POSTGRES_PASSWORD_FILE', () => {
    const asked: string[] = [];
    resolveRuntimeDbConfig({ ...base, ACOS_DB_APP_USER: 'acos_app' }, (n) => (asked.push(n), 'x'));
    expect(asked).toEqual(['ACOS_DB_APP_PASSWORD_FILE']);
  });
});

describe('enforceRuntimeRole (runtime nie wymaga superusera)', () => {
  const app = resolveRuntimeDbConfig({ ...base, ACOS_DB_APP_USER: 'acos_app' }, secrets);
  const legacy = resolveRuntimeDbConfig(base, secrets);

  it('rola zwykla przechodzi w obu trybach', async () => {
    await expect(enforceRuntimeRole(app, {}, roleDb({}), () => undefined)).resolves.toBeUndefined();
    await expect(enforceRuntimeRole(legacy, {}, roleDb({}), () => undefined)).resolves.toBeUndefined();
  });
  it('tryb app odrzuca superusera', async () => {
    await expect(enforceRuntimeRole(app, {}, roleDb({ rolsuper: true }), () => undefined)).rejects.toThrow(/rolsuper/);
  });
  it('tryb app odrzuca BYPASSRLS i CREATEROLE', async () => {
    await expect(enforceRuntimeRole(app, {}, roleDb({ rolbypassrls: true, rolcreaterole: true }), () => undefined)).rejects.toThrow(/rolcreaterole, rolbypassrls/);
  });
  it('legacy tylko ostrzega, chyba ze ACOS_DB_REQUIRE_NONSUPERUSER=1', async () => {
    const warns: string[] = [];
    await enforceRuntimeRole(legacy, {}, roleDb({ rolsuper: true }), (m) => warns.push(m));
    expect(warns).toHaveLength(1);
    await expect(
      enforceRuntimeRole(legacy, { ACOS_DB_REQUIRE_NONSUPERUSER: '1' }, roleDb({ rolsuper: true }), () => undefined),
    ).rejects.toThrow(/administracyjnych/);
  });
});
