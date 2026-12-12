import { createHmac } from 'node:crypto';

// Allowlista kluczy meta audytu: wyłącznie identyfikatory i kody techniczne, nigdy dane osobowe.
// Nowy klucz wymaga świadomego dopisania tutaj (przegląd pod kątem PII).
export const ALLOWED_META_KEYS: ReadonlySet<string> = new Set([
  'action_id', 'agent_id', 'approval_id', 'attempt', 'attempts', 'audit_sample', 'change_id', 'control_item', 'correlation_id', 'count', 'decision',
  'depth', 'duration_ms', 'error', 'from_state', 'instance_id', 'intent_id', 'jti', 'key_id', 'kind', 'max_depth', 'message_id', 'outbox_id', 'process_id',
  'reason_code', 'result', 'rule', 'rule_version', 'scope', 'severity', 'subject', 'subject_id', 'target_id',
  'created', 'manifest_name', 'manifest_version', 'mode', 'process_name', 'proposal_id', 'status', 'task_count',
  // Przegląd 08.12 (P1-G/H): techniczne skalary bez danych osobowych używane przez moduły domenowe.
  'category', 'code', 'enabled', 'format', 'http_status', 'level', 'max_score', 'minutes', 'months', 'number', 'period', 'phase', 'priority',
  'qty', 'score', 'sha256', 'source_kind', 'stage', 'to_phase', 'tool_name', 'version',
  'task_id', 'thread_id', 'to_state', 'trigger', 'ttl_sec', 'was_active', 'zone',
  // Przegląd PII 08.12 (audyt v6, baseline zerowy): liczniki, kody i enumy domenowe bez danych osobowych.
  // Liczniki i flagi:
  'added', 'above_appetite', 'batch', 'candidates', 'comm_items', 'departments_added', 'done_points', 'dpa_signed', 'duplicates', 'employees',
  'evidence_count', 'groups_added', 'imported', 'is_root', 'lines', 'net_minor', 'open', 'overall', 'pct', 'points', 'positions', 'processes',
  'profile_below_minimum', 'records', 'retention_days', 'reused', 'risks_cleared', 'solo_mode', 'stakeholders', 'suppliers', 'variance_qty',
  // Enumy, kody i typy (wartości ze słowników, nie wolny tekst):
  'channel', 'classification', 'department', 'event', 'from', 'gate', 'industry', 'item', 'legal_basis', 'methodology', 'permission', 'profile',
  'provider', 'purpose', 'raci', 'recommendation', 'risk_class', 'role', 'sentiment', 'sku', 'source', 'strategy', 'subject_type', 'to', 'treatment',
  // Daty/okresy techniczne i kody odesłań systemowych (potwierdzenie wysyłki), nie dane osobowe:
  'dispatch_ref', 'done_on', 'due_date', 'fiscal_year', 'next_attempt_at',
  // Skrót (sha256, 16 znaków) odwołania zewnętrznego (pracownik, klient, dostawca, faktura, adres IP): zamiast surowej wartości, patrz refHash.
  'ref_hash',
  // Własna rola i mały zespół (ADR-0026/0027): kody ról ze słownika, liczniki i flagi bez wolnego tekstu.
  'flags_enabled', 'hr_drafts', 'kinds', 'policies_applied', 'preset', 'role_code', 'roles', 'warnings',
]);

// Klucze będące samym identyfikatorem (`id`, `*_id`: project_id, risk_id, ...) są dozwolone bez wyliczania: wartość to UUID/kod, nie dane osobowe.
// Wartości i tak przechodzą walidację poniżej (skalar, bez spacji i "@", max 256 znaków).
const ID_KEY_RE = /^(?:[a-z][a-z0-9]*_)*id$/;
export const isAllowedMetaKey = (k: string): boolean => ALLOWED_META_KEYS.has(k) || ID_KEY_RE.test(k);

const MAX_STRING = 256;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export const isUuid = (s: string): boolean => UUID_RE.test(s);

// Klucze, których wartością bywa dłuższy ciąg cyfr/hex bez bycia daną osobową (skróty, tokeny, referencje techniczne).
const OPAQUE_VALUE_KEYS: ReadonlySet<string> = new Set(['sha256', 'ref_hash', 'jti', 'dispatch_ref', 'correlation_id', 'message_id', 'key_id', 'version']);
const IPV4_RE = /(?:^|[^0-9])(?:\d{1,3}\.){3}\d{1,3}(?:$|[^0-9])/;
const HEX_RE = /^[0-9a-f]+$/i;

// Wartość tekstowa klucza nie-identyfikatora nie może wyglądać jak numer telefonu/PESEL/NIP/IBAN (9+ cyfr po usunięciu separatorów) ani adres IPv4.
function assertNoPiiShape(k: string, v: string): void {
  if (OPAQUE_VALUE_KEYS.has(k) || ID_KEY_RE.test(k) || UUID_RE.test(v)) return;
  if (IPV4_RE.test(v)) throw new Error(`Wartość meta "${k}" wygląda jak adres IP (PII); użyj ref_hash.`);
  if (!(v.length >= 32 && HEX_RE.test(v)) && /\d{9,}/.test(v.replace(/[-.:+()/]/g, ''))) {
    throw new Error(`Wartość meta "${k}" wygląda jak numer telefonu/PESEL/NIP/IBAN (PII); użyj ref_hash.`);
  }
}

// Klucze enumowe: wartość to slug (lub UUID), nie wolny tekst. Nowa pozycja = zmiana kodu.
export const META_ENUM_KEYS: ReadonlySet<string> = new Set([
  'department', 'role', 'item', 'sku', 'profile', 'source', 'from', 'to', 'purpose', 'industry', 'channel', 'legal_basis', 'raci', 'risk_class',
  'sentiment', 'strategy', 'treatment', 'subject_type', 'classification', 'provider', 'permission', 'methodology', 'recommendation', 'gate', 'event',
]);
export const META_SLUG_RE = /^[a-z0-9][a-z0-9_.:-]{0,63}$/;
// event: wzorce subskrypcji webhookow (np. *, invoice.*)
export const META_EVENT_RE = /^(\*|[a-z0-9][a-z0-9_:-]*(\.([a-z0-9_:-]+|\*))*)$/;
export const META_SKU_RE = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,63}$/;
export const META_ID_CODE_RE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;

export function assertMetaValueShape(k: string, v: string): void {
  if (UUID_RE.test(v)) return;
  if (META_ENUM_KEYS.has(k)) {
    const re = k === 'sku' ? META_SKU_RE : k === 'event' ? META_EVENT_RE : META_SLUG_RE;
    if (!re.test(v)) {
      throw new Error(`Wartość meta "${k}" nie pasuje do wzorca enum (slug a-z0-9_.:- do 64 znaków lub UUID).`);
    }
  } else if (ID_KEY_RE.test(k) && !META_ID_CODE_RE.test(v)) {
    throw new Error(`Wartość meta "${k}" musi być UUID lub kodem do 64 znaków.`);
  }
}

export function validateMeta(meta: Record<string, unknown> | undefined): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(meta ?? {})) {
    if (!isAllowedMetaKey(k)) {
      throw new Error(`Klucz meta "${k}" nie jest na allowliście audytu (możliwe PII); użyj pii_vault i pii_ref.`);
    }
    if (v === null || typeof v === 'boolean') out[k] = v;
    else if (typeof v === 'number') {
      if (!Number.isFinite(v)) throw new Error(`Wartość meta "${k}" musi być liczbą skończoną.`);
      out[k] = v;
    } else if (typeof v === 'string') {
      if (v.length > MAX_STRING) throw new Error(`Wartość meta "${k}" przekracza ${MAX_STRING} znaków.`);
      // Wolny tekst (spacje) i adresy e-mail to najczęstsza droga wycieku PII do meta.
      if (/[\s@]/.test(v)) throw new Error(`Wartość meta "${k}" nie może zawierać spacji ani "@" (wolny tekst/PII); użyj payload lub pii_ref.`);
      assertMetaValueShape(k, v);
      assertNoPiiShape(k, v);
      out[k] = v;
    } else {
      throw new Error(`Wartość meta "${k}" musi być skalarem (napis, liczba, boolean, null).`);
    }
  }
  return out;
}

// Klucz HMAC instancji dla refHash (sekret instalatora acos_audit_hmac_key, min. 32 bajty). Goły sha256 małej przestrzeni wartości
// (numer telefonu, PESEL, adres IP) dałoby się odwrócić słownikiem, dlatego skrót jest kluczowany sekretem instancji.
export const MIN_REF_HASH_KEY_BYTES = 32;
// Stały klucz wyłącznie dla testów i dev (NODE_ENV != production); produkcja bez initRefHashKey kończy się błędem.
const DEV_REF_HASH_KEY = Buffer.from('acos-dev-only-ref-hash-key-not-for-production-use');
let refHashKey: Buffer | null = null;

export function initRefHashKey(key: Buffer): void {
  if (key.length < MIN_REF_HASH_KEY_BYTES) {
    throw new Error(`Klucz HMAC audytu musi mieć co najmniej ${MIN_REF_HASH_KEY_BYTES} bajtów (jest ${key.length}).`);
  }
  refHashKey = Buffer.from(key);
}

// Test/dev: czyści klucz (powrót do stanu sprzed startu).
export function resetRefHashKey(): void {
  refHashKey = null;
}

// Klucz z pliku sekretu (hex >= 64 znaków jest dekodowany, inaczej bajty UTF-8). Brak pliku lub za krótki klucz = błąd.
export function parseRefHashKey(raw: string): Buffer {
  const t = raw.trim();
  return /^[0-9a-fA-F]{64,}$/.test(t) && t.length % 2 === 0 ? Buffer.from(t, 'hex') : Buffer.from(t, 'utf8');
}

// Skrót odwołania zewnętrznego do meta audytu (zamiast surowego employee_ref, client_ref, ip itp.): pozwala korelować wpisy bez ujawniania wartości.
// HMAC-SHA256 kluczem instancji, 16 znaków hex. Produkcja bez klucza: błąd (fail closed).
export function refHash(value: string): string {
  let key = refHashKey;
  if (!key) {
    if (process.env['NODE_ENV'] === 'production') {
      throw new Error('Brak klucza HMAC audytu (ACOS_AUDIT_HMAC_KEY_FILE): refHash niedostępny na produkcji.');
    }
    key = DEV_REF_HASH_KEY;
  }
  return createHmac('sha256', key).update(value).digest('hex').slice(0, 16);
}
