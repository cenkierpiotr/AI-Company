import { ApiRequestError } from '../api/client';

export type ModuleViewState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'ready'; rows: Record<string, unknown>[] }
  | { kind: 'empty' }
  | { kind: 'disabled'; message: string }
  | { kind: 'forbidden'; message: string }
  | { kind: 'error'; message: string };

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

// Wyciąga wiersze z odpowiedzi API: pierwsza tablica we właściwościach, albo sam obiekt jako jeden wiersz.
export function extractRows(body: unknown): Record<string, unknown>[] {
  if (Array.isArray(body)) return body.filter(isRecord);
  if (!isRecord(body)) return [];
  for (const v of Object.values(body)) if (Array.isArray(v)) return v.filter(isRecord);
  const rest = Object.fromEntries(Object.entries(body).filter(([k]) => k !== 'ok' && k !== 'enabled'));
  return Object.keys(rest).length > 0 ? [rest] : [];
}

// Mapuje odpowiedź na stan widoku; enabled:false = moduł wyłączony (flaga off).
export function stateFromResponse(body: unknown): ModuleViewState {
  if (isRecord(body) && body['enabled'] === false) return { kind: 'disabled', message: 'Ta funkcja jest wyłączona w Twojej firmie.' };
  const rows = extractRows(body);
  return rows.length === 0 ? { kind: 'empty' } : { kind: 'ready', rows };
}

// 403 = brak uprawnień; 404 lub 409 z kodem *_DISABLED = moduł wyłączony.
export function stateFromError(e: unknown): ModuleViewState {
  if (e instanceof ApiRequestError) {
    const { status, message, hint } = e.error;
    const code = isRecord(e.body) && typeof e.body['code'] === 'string' ? e.body['code'] : '';
    if (status === 403) return { kind: 'forbidden', message: 'Brak uprawnień do tego modułu.' };
    if (status === 404 || (status === 409 && code.endsWith('_DISABLED'))) return { kind: 'disabled', message: 'Ta funkcja jest wyłączona w Twojej firmie lub chwilowo niedostępna.' };
    return { kind: 'error', message: `${message} ${hint}` };
  }
  return { kind: 'error', message: 'Nie udało się połączyć z serwerem. Spróbuj ponownie.' };
}

export function cellText(v: unknown): string {
  if (v === null || v === undefined) return 'brak danych';
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

export function columnsOf(rows: readonly Record<string, unknown>[]): string[] {
  const cols: string[] = [];
  for (const r of rows) for (const k of Object.keys(r)) if (!cols.includes(k)) cols.push(k);
  return cols;
}

export interface SectionSpec {
  id: string;
  title: string;
  /** Opis stanu pustego: co tu będzie i skąd się wezmą dane. */
  empty: string;
  /** Ścieżka API core, np. /api/v1/risk/heatmap. */
  path: string;
  /** Klucz tablicy w odpowiedzi (np. items); brak = cała odpowiedź bez pola ok. */
  key?: string;
  method?: 'GET' | 'POST';
  body?: Record<string, unknown>;
}

export interface ModuleSpec {
  slug: string;
  title: string;
  description: string;
  sections: SectionSpec[];
}

function toRows(v: unknown): Record<string, unknown>[] {
  if (Array.isArray(v)) return v.map((x) => (isRecord(x) ? x : { value: x }));
  if (isRecord(v)) return Object.keys(v).length === 0 ? [] : [v];
  return [];
}

/** Mapuje status HTTP i treść odpowiedzi (fetch po stronie serwera) na stan widoku. 404 i 409 *_DISABLED = moduł wyłączony. */
export function classifyResponse(status: number, body: unknown, key?: string): ModuleViewState {
  if (status === 403) return { kind: 'forbidden', message: 'Brak uprawnień do tego modułu.' };
  if (status === 404 || status === 501) return { kind: 'disabled', message: 'Ta funkcja jest wyłączona w Twojej firmie lub chwilowo niedostępna.' };
  const code = isRecord(body) ? body['code'] : undefined;
  if (status === 409 && typeof code === 'string' && code.endsWith('_DISABLED')) return { kind: 'disabled', message: 'Ta funkcja jest wyłączona w Twojej firmie lub chwilowo niedostępna.' };
  if (status === 401) return { kind: 'error', message: 'Sesja wygasła. Zaloguj się ponownie.' };
  if (status < 200 || status >= 300) return { kind: 'error', message: `Nie udało się pobrać danych (HTTP ${status}).` };
  if (isRecord(body) && body['enabled'] === false) return { kind: 'disabled', message: 'Ta funkcja jest wyłączona w Twojej firmie.' };
  let payload: unknown = body;
  if (key !== undefined && isRecord(body)) payload = body[key];
  else if (isRecord(body)) {
    const rest: Record<string, unknown> = { ...body };
    delete rest['ok'];
    payload = rest;
  }
  const rows = toRows(payload);
  return rows.length === 0 ? { kind: 'empty' } : { kind: 'ready', rows };
}

export interface Column {
  key: string;
  label: string;
}

const LABELS: Record<string, string> = {
  id: 'ID',
  ref: 'Ref',
  code: 'Kod',
  name: 'Nazwa',
  title: 'Tytuł',
  slug: 'Slug',
  status: 'Status',
  state: 'Stan',
  type: 'Typ',
  category: 'Kategoria',
  priority: 'Priorytet',
  channel: 'Kanał',
  site: 'Lokalizacja',
  property: 'Nieruchomość',
  counterparty: 'Kontrahent',
  direction: 'Kierunek',
  event: 'Zdarzenie',
  url: 'Adres',
  attempts: 'Próby',
  question: 'Pytanie',
  methodology: 'Metodyka',
  currentPhase: 'Faza',
  startDate: 'Start',
  endDate: 'Koniec',
  reviewDue: 'Przegląd do',
  goLiveOn: 'Uruchomienie',
  slaDueAt: 'Termin SLA',
  createdAt: 'Utworzono',
  updatedAt: 'Zmieniono',
  label: 'Etykieta',
  description: 'Opis',
  agent_id: 'Agent',
  instance_id: 'Instancja',
  roleCode: 'Rola',
  department: 'Dział',
  jobTitle: 'Stanowisko',
  severity: 'Waga',
  owner: 'Właściciel',
  ownerId: 'Właściciel',
  agentId: 'Agent',
  personaId: 'Persona',
  assignee: 'Przypisano do',
  intent: 'Akcja',
  intentType: 'Akcja',
  amount: 'Kwota',
  dueDate: 'Termin',
  dueAt: 'Termin',
  role: 'Rola',
  kind: 'Rodzaj',
  scope: 'Zakres',
  email: 'E-mail',
  phone: 'Telefon',
  notes: 'Notatki',
  version: 'Wersja',
  count: 'Liczba',
  total: 'Razem',
  autonomyLevel: 'Autonomia',
  tone: 'Ton',
  subject: 'Temat',
  slaDue: 'Termin SLA',
  customer: 'Klient',
};

const MAX_COLUMNS = 6;

export function columnLabel(key: string): string {
  if (LABELS[key]) return LABELS[key];
  const spaced = key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase();
  return spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

function isScalar(v: unknown): boolean {
  return v === null || ['string', 'number', 'boolean'].includes(typeof v);
}

/** Kolumny z pierwszych wierszy: tylko wartości skalarne, id pierwsze, maksymalnie sześć. */
export function deriveColumns(rows: readonly Record<string, unknown>[]): Column[] {
  const keys: string[] = [];
  for (const r of rows.slice(0, 20)) {
    for (const [k, v] of Object.entries(r)) {
      if (!keys.includes(k) && isScalar(v) && !/^(body|abstract|summary|content)$/.test(k)) keys.push(k);
    }
  }
  keys.sort((a, b) => (a === 'id' ? -1 : b === 'id' ? 1 : 0));
  return keys.slice(0, MAX_COLUMNS).map((key) => ({ key, label: columnLabel(key) }));
}

