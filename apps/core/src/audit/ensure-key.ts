import { randomBytes } from 'node:crypto';
import type { SecretStore } from '@acos/crypto';
import { AUDIT_KEY_NAME } from './hash.js';

/** Minimalna pula: wystarczy zapytanie (pg.Pool i AuditPool spelniaja ten interfejs). */
export interface KeyChainPool {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
}

/**
 * Get-or-create 32 losowych bajtow w SecretStore. Istniejacego klucza nigdy nie nadpisujemy
 * (rotacja = osobna, swiadoma operacja).
 */
export async function ensureSecretKey(secrets: SecretStore, keyName: string): Promise<'existing' | 'created'> {
  try {
    await secrets.get(keyName);
    return 'existing';
  } catch (e) {
    if ((e as { code?: string }).code !== 'SECRET_NOT_FOUND') throw e;
  }
  await secrets.set(keyName, randomBytes(32));
  return 'created';
}

/**
 * Swieza instalacja nie ma klucza HMAC lancucha audytu w SecretStore: tworzymy go raz.
 * Fail-closed: gdy lancuch audytu jest niepusty (audit_head.seq > 0), brak klucza oznacza utrate lub
 * odtworzenie wolumenu core-secrets bez secrets.json. Nowy klucz uniewazniłby weryfikacje payload_hash
 * dotychczasowych wpisow, wiec odmawiamy startu zamiast cicho go generowac.
 */
export async function ensureAuditKey(secrets: SecretStore, pool: KeyChainPool, keyName: string = AUDIT_KEY_NAME): Promise<'existing' | 'created'> {
  try {
    await secrets.get(keyName);
    return 'existing';
  } catch (e) {
    if ((e as { code?: string }).code !== 'SECRET_NOT_FOUND') throw e;
  }
  const head = await pool.query('SELECT seq FROM audit_head LIMIT 1');
  const seq = Number((head.rows[0] as { seq?: number | string } | undefined)?.seq ?? 0);
  if (seq > 0) {
    throw new Error(
      `Brak klucza HMAC audytu (${keyName}) w SecretStore, a lancuch audytu jest niepusty (seq=${seq}). ` +
        'Nie generuje nowego klucza (zerwalby weryfikacje historii). Odtworz plik secrets.json (KEK) z kopii ' +
        '(infra/ops/restore.sh, docs/runbooks/backup-restore.md) do wolumenu core-secrets i uruchom ponownie.',
    );
  }
  await secrets.set(keyName, randomBytes(32));
  return 'created';
}

export const KEK_NAME = 'kek-1';

/**
 * Swieza instalacja nie ma KEK-a (kek-1), ktory szyfruje klucze podmiotow (PII, shredding). Tworzymy go raz.
 * Fail-closed: gdy w subject_keys sa wpisy, brak KEK-a = utrata secrets.json; nowy KEK uczynilby PII nieodczytalnym.
 */
export async function ensureKek(secrets: SecretStore, pool: KeyChainPool, keyName: string = KEK_NAME): Promise<'existing' | 'created'> {
  try {
    await secrets.get(keyName);
    return 'existing';
  } catch (e) {
    if ((e as { code?: string }).code !== 'SECRET_NOT_FOUND') throw e;
  }
  const r = await pool.query('SELECT count(*)::int AS n FROM subject_keys');
  const n = Number((r.rows[0] as { n?: number | string } | undefined)?.n ?? 0);
  if (n > 0) {
    throw new Error(
      `Brak KEK-a (${keyName}) w SecretStore, a w subject_keys jest ${n} wpisow. Nie generuje nowego (PII stalby sie nieodczytalny). ` +
        'Odtworz secrets.json z kopii (docs/runbooks/backup-restore.md) i uruchom ponownie.',
    );
  }
  await secrets.set(keyName, randomBytes(32));
  return 'created';
}
