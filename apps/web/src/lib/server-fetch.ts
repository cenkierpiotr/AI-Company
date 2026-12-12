import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL } from './session';

export const CORE_TIMEOUT_MS = 5000;

// Odczyt JSON z core po stronie serwera z ciasteczkami sesji; blad zwracany jako tekst dla widoku.
export async function coreGet<T>(path: string): Promise<{ data?: T; error?: string }> {
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}${path}`, { headers: { cookie }, cache: 'no-store', signal: AbortSignal.timeout(CORE_TIMEOUT_MS) });
    if (res.status === 404) return {};
    if (!res.ok) return { error: `Nie udało się pobrać danych (HTTP ${res.status}).` };
    return { data: (await res.json()) as T };
  } catch {
    return { error: 'Nie udało się połączyć z serwerem.' };
  }
}
