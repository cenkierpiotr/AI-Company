import { headers } from 'next/headers';
import type { SessionInfo } from '@acos/contracts';
import { CORE_INTERNAL_URL } from './session';

// Odczyt headers() wymusza renderowanie per żądanie, dzięki czemu Next dokleja nonce z CSP do swoich skryptów.
// Rozróżniamy brak logowania (401) od awarii core: przy awarii pokazujemy baner zamiast widoku wylogowanego.
export type SessionResult = { kind: 'ok'; session: SessionInfo } | { kind: 'anon' } | { kind: 'error' };

export const SESSION_TIMEOUT_MS = 5000;

export async function currentSession(): Promise<SessionResult> {
  const h = await headers();
  const cookie = h.get('cookie');
  if (!cookie) return { kind: 'anon' };
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/auth/me`, { headers: { cookie }, cache: 'no-store', signal: AbortSignal.timeout(SESSION_TIMEOUT_MS) });
    if (res.ok) return { kind: 'ok', session: (await res.json()) as SessionInfo };
    return res.status === 401 || res.status === 403 ? { kind: 'anon' } : { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

