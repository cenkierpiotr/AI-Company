import { randomBytes } from 'node:crypto';
import type { AuditSink } from '@acos/contracts';
import type { AuditClient, AuditPool } from '../audit/pool.js';
import { hashPassword } from '../auth/password.js';

// Sciezka pierwszego administratora (bootstrap): CLI wywolywane z install.sh, idempotentne, bez sekretow w repo.
// Haslo: z pliku (Docker secret) albo generowane jednorazowo i wypisywane na stdout (nigdzie nie zapisywane jawnie).

export const MIN_PASSWORD_LENGTH = 12;
const LOGIN_RE = /^[a-z0-9][a-z0-9._-]{2,63}$/;
/** Klucz blokady doradczej: rownolegle uruchomienia bootstrapu nie utworza dwoch administratorow. */
const ADVISORY_LOCK_KEY = 470_001;

export interface BootstrapAdminInput {
  login: string;
  /** Brak = haslo jednorazowe generowane losowo (zwracane w wyniku). */
  password?: string;
  systemActorId: string;
}

export type BootstrapAdminResult =
  | { status: 'created'; accountId: string; login: string; generatedPassword?: string }
  | { status: 'exists'; adminCount: number };

export interface BootstrapAdminDeps {
  pool: AuditPool;
  audit: AuditSink;
  /** Test: tani hasher zamiast argon2id. */
  hash?: (password: string) => Promise<string>;
}

export function generatePassword(): string {
  return randomBytes(18).toString('base64url');
}

export function validateBootstrapInput(i: BootstrapAdminInput): void {
  if (!LOGIN_RE.test(i.login)) throw new Error('bootstrap-admin: login musi miec 3-64 znaki: a-z, 0-9, ".", "_", "-".');
  if (i.password !== undefined && i.password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`bootstrap-admin: haslo musi miec co najmniej ${MIN_PASSWORD_LENGTH} znakow.`);
  }
}

/**
 * Tworzy pierwszego administratora (osoba human + konto admin) tylko gdy w bazie nie ma aktywnego admina.
 * Idempotentne: kolejne uruchomienia zwracaja 'exists' bez zmian. Wpis w audycie w tej samej transakcji.
 */
export async function bootstrapAdmin(deps: BootstrapAdminDeps, input: BootstrapAdminInput): Promise<BootstrapAdminResult> {
  validateBootstrapInput(input);
  const password = input.password ?? generatePassword();
  const passwordHash = await (deps.hash ?? hashPassword)(password);
  const client: AuditClient = await deps.pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock($1)', [ADVISORY_LOCK_KEY]);
    const admins = await client.query("SELECT count(*)::int AS n FROM user_accounts WHERE role = 'admin' AND is_active");
    const adminCount = Number((admins.rows[0] as { n: number | string } | undefined)?.n ?? 0);
    if (adminCount > 0) {
      await client.query('ROLLBACK');
      return { status: 'exists', adminCount };
    }
    const taken = await client.query('SELECT 1 FROM user_accounts WHERE login = $1', [input.login]);
    if (taken.rows.length > 0) throw new Error('bootstrap-admin: login jest zajety przez konto bez roli admin; wybierz inny login.');
    const person = await client.query("INSERT INTO people (kind) VALUES ('human') RETURNING id");
    const personId = String((person.rows[0] as { id: string }).id);
    const acc = await client.query(
      "INSERT INTO user_accounts (person_id, person_kind, login, role, password_hash) VALUES ($1, 'human', $2, 'admin', $3) RETURNING id",
      [personId, input.login, passwordHash],
    );
    const accountId = String((acc.rows[0] as { id: string }).id);
    await deps.audit.append(
      {
        actor: { kind: 'system', id: input.systemActorId },
        action: 'auth.bootstrap_admin_created',
        meta: { target_id: accountId, kind: 'bootstrap', scope: 'admin' },
      },
      { tx: client },
    );
    await client.query('COMMIT');
    return { status: 'created', accountId, login: input.login, ...(input.password === undefined ? { generatedPassword: password } : {}) };
  } catch (e) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw e;
  } finally {
    client.release();
  }
}
