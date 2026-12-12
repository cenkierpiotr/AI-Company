import { createHash } from 'node:crypto';
import { CryptoError } from '@acos/crypto';
import type postgres from 'postgres';

// Stała przestrzeń nazw UUID v5 dla podmiotów danych (nie jest sekretem).
const NAMESPACE = Buffer.from('6b1d5e0a4c3f4b6e9a2d7f10c8e35a91'.replace(/-/g, ''), 'hex');

// Lokalny identyfikator (przestrzeń + id, np. people/<uuid>) na stabilny subject_id (UUID v5).
// Identyfikator lokalny MUSI być nieprzewidywalny i nie może być daną osobową (np. email),
// bo UUID v5 to funkcja deterministyczna; używaj uuid rekordu, nie wartości PII.
export function subjectIdFor(namespace: string, localId: string): string {
  if (!namespace || !localId || namespace.includes(':')) {
    throw new CryptoError(
      'INVALID_INPUT',
      'Niepoprawny identyfikator podmiotu (pusta przestrzeń/id lub ":" w przestrzeni).',
      'Podaj niepustą przestrzeń bez ":" oraz nieprzewidywalny identyfikator lokalny.',
    );
  }
  const h = createHash('sha1').update(NAMESPACE).update(`${namespace}:${localId}`, 'utf8').digest();
  h[6] = (h[6]! & 0x0f) | 0x50;
  h[8] = (h[8]! & 0x3f) | 0x80;
  const x = h.subarray(0, 16).toString('hex');
  return `${x.slice(0, 8)}-${x.slice(8, 12)}-${x.slice(12, 16)}-${x.slice(16, 20)}-${x.slice(20, 32)}`;
}

// Rejestruje podmiot w data_subjects (idempotentnie) i zwraca jego subject_id.
export async function ensureSubject(sql: postgres.Sql, namespace: string, localId: string): Promise<string> {
  const id = subjectIdFor(namespace, localId);
  await sql`INSERT INTO data_subjects (id) VALUES (${id}) ON CONFLICT DO NOTHING`;
  return id;
}
