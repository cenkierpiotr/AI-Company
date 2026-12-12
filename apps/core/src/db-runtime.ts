// P0-1 (audyt CTO 2026-12-07): runtime core laczy sie rola nie-superuserowa (acos_app, czlonek app_rw),
// a migracje/DDL ida osobnym adresem admina (packages/db cli: ACOS_DB_ADMIN_URL).
// Tryb "app" wlacza ACOS_DB_APP_USER; bez niego dziala tryb "legacy" (POSTGRES_USER), zachowany dla zgodnosci.

export interface RuntimeDbConfig {
  readonly host: string;
  readonly database: string;
  readonly user: string;
  readonly password: string;
  readonly mode: 'app' | 'legacy';
}

type Env = Readonly<Record<string, string | undefined>>;

export function resolveRuntimeDbConfig(env: Env, readSecret: (fileEnvName: string) => string): RuntimeDbConfig {
  // Fail-closed: tryb trwaly bez danych polaczenia = czytelny blad zamiast cichego powrotu do pamieci procesu.
  if (usePersistentStores(env) && !env['POSTGRES_HOST']) {
    throw new Error('Magazyny trwale wlaczone (ACOS_PERSISTENT_STORES=1, DATABASE_URL albo NODE_ENV=production), ale brak POSTGRES_HOST/POSTGRES_DB: ustaw polaczenie z Postgresem (docs/operator/zmienne-srodowiskowe.md).');
  }
  const need = (name: string): string => {
    const v = env[name];
    if (!v) throw new Error(`Brak zmiennej ${name}`);
    return v;
  };
  const host = need('POSTGRES_HOST');
  const database = need('POSTGRES_DB');
  const appUser = env['ACOS_DB_APP_USER'];
  if (appUser) {
    return { host, database, user: appUser, password: readSecret('ACOS_DB_APP_PASSWORD_FILE'), mode: 'app' };
  }
  return { host, database, user: need('POSTGRES_USER'), password: readSecret('POSTGRES_PASSWORD_FILE'), mode: 'legacy' };
}

export function runtimeDbUrl(c: RuntimeDbConfig): string {
  return `postgres://${encodeURIComponent(c.user)}:${encodeURIComponent(c.password)}@${c.host}/${c.database}`;
}

export interface RoleQuery {
  query(sql: string): Promise<{ rows: Array<Record<string, unknown>> }>;
}

// Zwraca opis naruszenia albo undefined. Superuser/CREATEROLE/BYPASSRLS omijaja GRANT/REVOKE.
export async function findRuntimeRoleViolation(db: RoleQuery): Promise<string | undefined> {
  const r = await db.query(
    'SELECT rolname, rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = current_user',
  );
  const row = r.rows[0];
  if (!row) return 'nie znaleziono biezacej roli w pg_roles';
  const bad = ['rolsuper', 'rolcreaterole', 'rolcreatedb', 'rolbypassrls'].filter((k) => row[k] === true);
  return bad.length ? `rola ${String(row['rolname'])} ma uprawnienia: ${bad.join(', ')}` : undefined;
}

export function requiresNonSuperuser(cfg: RuntimeDbConfig, env: Env): boolean {
  return cfg.mode === 'app' || env['ACOS_DB_REQUIRE_NONSUPERUSER'] === '1';
}

export async function enforceRuntimeRole(
  cfg: RuntimeDbConfig,
  env: Env,
  db: RoleQuery,
  warn: (m: string) => void,
): Promise<void> {
  const violation = await findRuntimeRoleViolation(db);
  if (!violation) return;
  if (requiresNonSuperuser(cfg, env)) throw new Error(`Runtime DB wymaga roli bez uprawnien administracyjnych: ${violation}`);
  warn(`P0-1: runtime laczy sie z baza jako rola uprzywilejowana (${violation}); ustaw ACOS_DB_APP_USER (docs/runbooks/db-roles.md)`);
}

// Inbox, zatwierdzenia i control-plane: Pg gdy ACOS_PERSISTENT_STORES=1, DATABASE_URL albo NODE_ENV=production.
// Pamiec procesu zostaje wylacznie dla uruchomien in-process (testy, e2e, dev).
export function usePersistentStores(env: Env): boolean {
  return env['ACOS_PERSISTENT_STORES'] === '1' || Boolean(env['DATABASE_URL']) || env['NODE_ENV'] === 'production';
}
