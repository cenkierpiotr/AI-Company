import { RegexPiiDetector, type PiiDetector, type PiiKind, type PiiMatch } from './pii.js';

export type PresidioPiiKind = PiiKind;
export type PresidioPiiMatch = PiiMatch;

const digitsOf = (s: string): number[] => [...s].filter((c) => c >= '0' && c <= '9').map(Number);
const wsum = (d: number[], w: number[]): number => w.reduce((a, x, i) => a + x * (d[i] ?? 0), 0);

export function isValidRegon(s: string): boolean {
  const d = digitsOf(s);
  if (d.length === 9) {
    const c = wsum(d, [8, 9, 2, 3, 4, 5, 6, 7]) % 11;
    return (c === 10 ? 0 : c) === d[8];
  }
  if (d.length === 14) {
    if (!isValidRegon(d.slice(0, 9).join(''))) return false;
    const c = wsum(d, [2, 4, 8, 5, 0, 9, 7, 3, 6, 1, 2, 4, 8]) % 11;
    return (c === 10 ? 0 : c) === d[13];
  }
  return false;
}

/** Seria i numer dowodu osobistego: 3 litery + 6 cyfr, cyfra kontrolna na pozycji 4 (waga 9). */
export function isValidIdCard(s: string): boolean {
  const t = s.replace(/\s/g, '').toUpperCase();
  if (!/^[A-Z]{3}\d{6}$/.test(t)) return false;
  const v = [...t].map((c) => (c >= 'A' && c <= 'Z' ? 10 + c.charCodeAt(0) - 65 : Number(c)));
  return wsum(v, [7, 3, 1, 9, 7, 3, 1, 7, 3]) % 10 === 0;
}

interface Rule {
  kind: PresidioPiiKind;
  re: RegExp;
  valid: (m: string) => boolean;
}

const WORD = "[A-ZĄĆĘŁŃÓŚŹŻ][a-ząćęłńóśźż-]+";
const RULES: Rule[] = [
  { kind: 'regon', re: /(?<![\d-])(?:\d{14}|\d{9})(?![\d-])/g, valid: isValidRegon },
  { kind: 'id_card', re: /(?<![A-Za-z\d])[A-Z]{3}\s?\d{6}(?![\d])/g, valid: isValidIdCard },
  {
    kind: 'address',
    // ul./ulica/al./pl. + nazwa (fleksja: dowolna koncowka) + numer domu[/lokalu] + opcjonalnie kod i miasto
    re: new RegExp(
      `\\b(?:ul\\.|ulicy|ulica|al\\.|aleja|alei|pl\\.|plac|placu)\\s+${WORD}(?:\\s${WORD})?\\s\\d+[A-Za-z]?(?:/\\d+[A-Za-z]?)?(?:,\\s*\\d{2}-\\d{3}\\s+${WORD})?`,
      'gu',
    ),
    valid: () => true,
  },
];

/** Detektor lokalnych rozpoznawaczy PL (to samo, co custom recognizers w sidecarze Presidio). */
export class PlRecognizers implements PiiDetector {
  private readonly base = new RegexPiiDetector();

  detect(text: string): PresidioPiiMatch[] {
    const found: PresidioPiiMatch[] = [];
    for (const rule of RULES) {
      for (const m of text.matchAll(rule.re)) {
        const start = m.index ?? 0;
        const end = start + m[0].length;
        if (rule.valid(m[0])) found.push({ kind: rule.kind, start, end });
      }
    }
    for (const b of this.base.detect(text)) {
      // 9 cyfr po slowie REGON to nie telefon (nawet z bledna suma).
      if (b.kind === 'phone' && /REGON\W{0,3}$/i.test(text.slice(Math.max(0, b.start - 12), b.start))) continue;
      found.push(b);
    }
    return mergeMatches(found);
  }
}

/** Laczy trafienia z wielu zrodel: przy nakladaniu wygrywa dluzsze (a przy remisie wczesniejsze w kolejnosci). */
export function mergeMatches<T extends { start: number; end: number }>(all: readonly T[]): T[] {
  const sorted = [...all].sort((a, b) => b.end - b.start - (a.end - a.start) || a.start - b.start);
  const out: T[] = [];
  for (const m of sorted) if (!out.some((o) => m.start < o.end && m.end > o.start)) out.push(m);
  return out.sort((a, b) => a.start - b.start);
}

export interface PresidioEntity {
  entity_type: string;
  start: number;
  end: number;
  score: number;
}

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string; signal?: AbortSignal },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const ENTITY_MAP: Record<string, PresidioPiiKind> = {
  PL_PESEL: 'pesel',
  PL_NIP: 'nip',
  PL_REGON: 'regon',
  IBAN_CODE: 'iban',
  PL_ID_CARD: 'id_card',
  PL_ADDRESS: 'address',
  EMAIL_ADDRESS: 'email',
  PHONE_NUMBER: 'phone',
  PERSON: 'person',
};

export interface PresidioOptions {
  baseUrl?: string;
  fetchImpl?: FetchLike;
  minScore?: number;
  timeoutMs?: number;
}

/** Blad sidecara: wywolujacy decyduje o fallbacku; domyslnie detectAsync wraca do regex. */
export class PresidioUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PresidioUnavailableError';
  }
}

/**
 * Adapter Presidio (sidecar Python w kontenerze core, 127.0.0.1:5002, ADR-0006).
 * `detect` (synchroniczny, interfejs PiiDetector) uzywa lokalnych rozpoznawaczy PL;
 * `detectAsync` dodaje NER (osoby) z Presidio i scala wyniki. Przy awarii sidecara
 * zwraca wynik lokalny (regex jest zawsze fallbackiem), a `lastError` sygnalizuje stan.
 */
export class PresidioPiiDetector implements PiiDetector {
  lastError: PresidioUnavailableError | null = null;
  private readonly local = new PlRecognizers();
  private readonly baseUrl: string;
  private readonly fetchImpl: FetchLike;
  private readonly minScore: number;
  private readonly timeoutMs: number;

  constructor(opts: PresidioOptions = {}) {
    this.baseUrl = opts.baseUrl ?? 'http://127.0.0.1:5002';
    this.fetchImpl = opts.fetchImpl ?? (globalThis.fetch as unknown as FetchLike);
    this.minScore = opts.minScore ?? 0.5;
    this.timeoutMs = opts.timeoutMs ?? 5000;
  }

  detect(text: string): PresidioPiiMatch[] {
    return this.local.detect(text);
  }

  async detectAsync(text: string): Promise<PresidioPiiMatch[]> {
    const local = this.local.detect(text);
    try {
      const res = await this.fetchImpl(`${this.baseUrl}/analyze`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ text, language: 'pl' }),
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) throw new PresidioUnavailableError(`Presidio zwrocilo HTTP ${res.status}.`);
      const body = (await res.json()) as unknown;
      if (!Array.isArray(body)) throw new PresidioUnavailableError('Odpowiedz Presidio nie jest lista.');
      this.lastError = null;
      const remote: PresidioPiiMatch[] = [];
      for (const e of body as PresidioEntity[]) {
        const kind = ENTITY_MAP[e.entity_type];
        if (!kind || e.score < this.minScore || !(e.start >= 0 && e.end > e.start && e.end <= text.length)) continue;
        // Rodzaje z sumami kontrolnymi przyjmujemy z Presidio tylko, gdy lokalna walidacja je potwierdza.
        if (kind === 'person' || kind === 'address') remote.push({ kind, start: e.start, end: e.end });
      }
      return mergeMatches([...local, ...remote]);
    } catch (err) {
      this.lastError =
        err instanceof PresidioUnavailableError ? err : new PresidioUnavailableError(`Presidio niedostepne: ${String(err)}`);
      return local;
    }
  }
}

/** Magazyn wartosci PII (np. PiiVaultRepo): zapis zwraca referencje, odczyt odwraca ja. */
export interface PiiTokenVault {
  write(subjectId: string, field: string, value: string): Promise<{ id: string }>;
  read(id: string): Promise<string>;
}

export interface TokenizeResult {
  text: string;
  /** token -> pii_ref (id rekordu w pii_vault); sama mapa nie zawiera wartosci jawnych. */
  map: Record<string, string>;
}

/** Odwracalne maskowanie: wartosc trafia do vaulta, w tekscie zostaje token `[[PII:rodzaj:n]]`. */
export async function tokenizeReversible(
  text: string,
  matches: readonly { kind: string; start: number; end: number }[],
  vault: PiiTokenVault,
  subjectId: string,
): Promise<TokenizeResult> {
  const map: Record<string, string> = {};
  let out = '';
  let pos = 0;
  let n = 0;
  const seen = new Map<string, string>();
  for (const m of mergeMatches(matches)) {
    const value = text.slice(m.start, m.end);
    const key = `${m.kind}\u0000${value}`;
    let token = seen.get(key);
    if (!token) {
      n += 1;
      token = `[[PII:${m.kind}:${n}]]`;
      const { id } = await vault.write(subjectId, m.kind, value);
      map[token] = id;
      seen.set(key, token);
    }
    out += text.slice(pos, m.start) + token;
    pos = m.end;
  }
  return { text: out + text.slice(pos), map };
}

/** Odwraca tokeny na wartosci z vaulta (tylko dla uprawnionego wywolujacego). */
export async function detokenize(text: string, map: Record<string, string>, vault: PiiTokenVault): Promise<string> {
  let out = text;
  for (const [token, ref] of Object.entries(map)) out = out.split(token).join(await vault.read(ref));
  return out;
}
