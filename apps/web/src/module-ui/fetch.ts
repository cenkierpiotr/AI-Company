import { classifyResponse, type ModuleViewState, type SectionSpec } from './model';

type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export const SECTION_TIMEOUT_MS = 5000;

/** Pobranie sekcji z core po stronie serwera (cookie sesji przekazane dalej). Błąd sieci = stan błędu. */
export async function fetchSection(base: string, cookie: string, s: SectionSpec, f: FetchLike = fetch): Promise<ModuleViewState> {
  try {
    const post = s.method === 'POST';
    const res = await f(`${base}${s.path}`, {
      method: post ? 'POST' : 'GET',
      headers: post ? { cookie, 'content-type': 'application/json' } : { cookie },
      ...(post ? { body: JSON.stringify(s.body ?? {}) } : {}),
      cache: 'no-store',
      signal: AbortSignal.timeout(SECTION_TIMEOUT_MS),
    });
    let body: unknown = null;
    try {
      body = await res.json();
    } catch {
      body = null;
    }
    return classifyResponse(res.status, body, s.key);
  } catch {
    return { kind: 'error', message: 'Nie udało się połączyć z serwerem.' };
  }
}
