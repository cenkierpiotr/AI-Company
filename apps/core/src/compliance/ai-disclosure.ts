// Ujawnienie AI na starcie rozmowy telefonicznej i sesji czatu (art. 50 ust. 1 AI Act: osoba musi wiedziec,
// ze rozmawia z systemem AI). Modul domyslnie WYLACZONY: tylko jawne ACOS_AI_DISCLOSURE_ENABLED=1.
// Tekst konfigurowalny per kanal (ACOS_AI_DISCLOSURE_TEXT_VOICE / _CHAT), domyslnie po polsku.
type Env = Record<string, string | undefined>;

export type DisclosureChannel = 'voice' | 'chat';

export const AI_DISCLOSURE_DEFAULT_TEXT: Readonly<Record<DisclosureChannel, string>> = {
  voice: 'Dzień dobry, z tej strony wirtualny asystent oparty na sztucznej inteligencji. Rozmawia Pan lub Pani z systemem AI, nie z człowiekiem.',
  chat: 'Uwaga: rozmawiasz z asystentem opartym na sztucznej inteligencji, nie z człowiekiem.',
};

const MAX_TEXT = 500;

export const isAiDisclosureEnabled = (env: Env): boolean => env['ACOS_AI_DISCLOSURE_ENABLED'] === '1';

/** Tekst ujawnienia dla kanalu; konfiguracja env (przycieta, 1-500 znakow) albo domyslny PL. */
export function aiDisclosureText(env: Env, channel: DisclosureChannel): string {
  const raw = env[`ACOS_AI_DISCLOSURE_TEXT_${channel.toUpperCase()}`]?.trim();
  return raw !== undefined && raw.length > 0 && raw.length <= MAX_TEXT ? raw : AI_DISCLOSURE_DEFAULT_TEXT[channel];
}

/**
 * Doklada ujawnienie na poczatku tresci. Tekst: prefiks z pusta linia. Obiekt: pole `ai_disclosure`
 * (wypowiadane/wyswietlane przez adapter na starcie) i `ai_disclosure_at: 'start'`. Idempotentne.
 */
export function applyAiDisclosure(body: unknown, text: string): unknown {
  if (typeof body === 'string') return body.startsWith(text) ? body : `${text}\n\n${body}`;
  if (body !== null && typeof body === 'object' && !Array.isArray(body)) {
    return { ...(body as Record<string, unknown>), ai_disclosure: text, ai_disclosure_at: 'start' };
  }
  return { ai_disclosure: text, ai_disclosure_at: 'start', content: body };
}
