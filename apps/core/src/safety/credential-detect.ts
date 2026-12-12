/**
 * Detekcja poswiadczen w zadaniach wychodzacych (naglowki, URL, body). Rozszerza wczesniejszy detektor telephony
 * (tylko Basic i password|pass|api_key) o Bearer, JWT, klucze API, AWS, PEM, basic auth w URL oraz JSON z haslem.
 * Zwraca wylacznie rodzaje wykrytych poswiadczen (nigdy ich wartosci), wiec wynik mozna logowac.
 */
export type CredentialKind = 'basic_auth' | 'bearer' | 'jwt' | 'api_key_header' | 'api_key_param' | 'aws_access_key' | 'pem_private_key' | 'url_userinfo' | 'json_secret';

export interface CredentialRequest {
  url?: string | undefined;
  headers?: Record<string, string> | undefined;
  body?: string | undefined;
}

const SENSITIVE_HEADERS = /^(x-api-key|api-key|apikey|x-auth-token|x-access-token|x-amz-security-token|x-secret|x-token|private-token|cookie)$/i;
const SECRET_PARAM = '(?:password|passwd|pass|pwd|secret|client_secret|api[_-]?key|apikey|access_token|auth_token|token|key|signature|sig)';
// Parametr formularza/zapytania na poczatku lub po & / ? z niepusta wartoscia.
const PARAM_RE = new RegExp(`(?:^|[&?])${SECRET_PARAM}=[^&\\s]+`, 'i');
// JSON: "password": "x" (rowniez nazwy zlozone, np. db_password, clientSecret).
// S-01 (ReDoS): klucz ograniczony do 256 znakow, a slowo kluczowe sprawdzane osobno na przechwyconym kluczu,
// bez zagniezdzonych kwantyfikatorow (poprzedni wzorzec byl kwadratowy dla "password" powtorzonego w dlugim ciagu bez cudzyslowu).
const JSON_KEY_RE = /"([^"]{1,256})"(?=\s*:\s*"[^"]+")/g;
const JSON_SECRET_KEY = /password|passwd|secret|api[_-]?key|apikey|access[_-]?token|auth[_-]?token|private[_-]?key/i;
function hasJsonSecret(b: string): boolean {
  for (const m of b.matchAll(JSON_KEY_RE)) if (JSON_SECRET_KEY.test(m[1]!)) return true;
  return false;
}
// JWT: liniowy skan segmentow base64url rozdzielonych kropkami (regex z \{8,} byl kwadratowy dla "eyJ...-eyJ...-" bez kropki).
function hasJwt(v: string): boolean {
  for (const seg of v.split(/[^A-Za-z0-9_.-]+/)) {
    if (seg.length < 25 || !seg.includes('eyJ')) continue;
    const parts = seg.split('.');
    for (let i = 0; i + 2 < parts.length; i++) {
      const h = parts[i]!;
      const p = parts[i + 1]!;
      if ((h.startsWith('eyJ') || h.includes('-eyJ')) && h.length >= 11 && p.startsWith('eyJ') && p.length >= 11 && parts[i + 2]!.length >= 4) return true;
    }
  }
  return false;
}
const AWS_RE = /\b(?:AKIA|ASIA|AGPA|AIDA|AROA)[A-Z0-9]{16}\b/;
const PEM_RE = /-----BEGIN (?:[A-Z]+ ){0,4}PRIVATE KEY(?: BLOCK)?-----/;

/** Zwraca unikalne rodzaje wykrytych poswiadczen (pusta tablica = brak). */
export function detectCredentials(req: CredentialRequest): CredentialKind[] {
  const found = new Set<CredentialKind>();
  for (const [k, v] of Object.entries(req.headers ?? {})) {
    const name = k.toLowerCase();
    if (name === 'authorization' || name === 'proxy-authorization') {
      if (/^\s*basic\s+\S/i.test(v)) found.add('basic_auth');
      else if (/^\s*bearer\s+\S/i.test(v)) found.add('bearer');
      else if (v.trim().length > 0) found.add('api_key_header');
    } else if (SENSITIVE_HEADERS.test(name) && v.trim().length > 0) found.add('api_key_header');
    if (hasJwt(v)) found.add('jwt');
    if (AWS_RE.test(v)) found.add('aws_access_key');
  }
  if (req.url) {
    try {
      const u = new URL(req.url);
      if (u.username || u.password) found.add('url_userinfo');
      if (PARAM_RE.test(u.search)) found.add('api_key_param');
    } catch {
      if (/^[a-z][a-z0-9+.-]*:\/\/[^/\s@]+@/i.test(req.url)) found.add('url_userinfo');
      if (PARAM_RE.test(req.url)) found.add('api_key_param');
    }
    if (hasJwt(req.url)) found.add('jwt');
    if (AWS_RE.test(req.url)) found.add('aws_access_key');
  }
  const b = req.body;
  if (b !== undefined && b.length > 0) {
    if (PARAM_RE.test(b)) found.add('api_key_param');
    if (hasJsonSecret(b)) found.add('json_secret');
    if (hasJwt(b)) found.add('jwt');
    if (AWS_RE.test(b)) found.add('aws_access_key');
    if (PEM_RE.test(b)) found.add('pem_private_key');
    if (/\bbearer\s+[A-Za-z0-9._~+/-]{8,}=*/i.test(b)) found.add('bearer');
  }
  return [...found];
}

export const carriesCredentials = (req: CredentialRequest): boolean => detectCredentials(req).length > 0;
