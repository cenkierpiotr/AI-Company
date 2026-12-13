import { SystemClock } from '@acos/contracts';
import { buildEffectPreview } from './effect-preview';
import { addressList, formatAmount } from './render-draft';
import { intentLabel } from '../ui/labels';

type Payload = Record<string, unknown>;
const str = (v: unknown): string => (typeof v === 'string' ? v : v === undefined || v === null ? '' : String(v));

/** Czas wzgledny po polsku: "teraz", "9 godz. temu", "2 dni temu". */
export function timeAgo(iso: string | undefined, now: number = new SystemClock().nowMs()): string {
  if (!iso) return '';
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const min = Math.max(0, Math.round((now - t) / 60_000));
  if (min < 1) return 'przed chwilą';
  if (min < 60) return `${min} min temu`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} godz. temu`;
  const d = Math.round(h / 24);
  return d === 1 ? 'wczoraj' : `${d} dni temu`;
}

/** Jedna linia sedna szkicu: kontrahent i kwota, temat maila albo tytul zadania. Pusta, gdy szkic nie jest jeszcze znany. */
export function summaryLine(type: string, payload: Payload | undefined): string {
  if (!payload) return '';
  if (/^intent\.payment\./.test(type)) {
    const parts = [str(payload['recipient']), payload['amount'] !== undefined ? formatAmount(payload['amount'], payload['currency']) : ''].filter(Boolean);
    return parts.join(', ');
  }
  if (/^intent\.email\./.test(type)) {
    const to = addressList(payload['to'])[0] ?? '';
    const subject = str(payload['subject']);
    return [subject, to ? `do ${to}` : ''].filter(Boolean).join(' ');
  }
  return str(payload['title']);
}

/** Tytul jako zdanie czlowieka, np. "Zapłać ACME Sp. z o.o., 1250.50 PLN"; bez szkicu zostaje etykieta akcji. */
export function humanTitle(type: string, payload: Payload | undefined): string {
  if (payload && /^intent\.payment\./.test(type)) {
    const s = summaryLine(type, payload);
    if (s) return `Zapłać ${s}`;
  }
  return intentLabel(type);
}

/** Etykieta przycisku zatwierdzenia: dla platnosci z kwota w tresci. */
export function approveLabel(type: string, payload: Payload | undefined): string {
  if (payload && /^intent\.payment\./.test(type) && payload['amount'] !== undefined) return `Zatwierdź ${formatAmount(payload['amount'], payload['currency'])}`;
  return 'Zatwierdź';
}

/** Zdanie o skutku zatwierdzenia, pokazywane od razu nad przyciskami. */
export function effectSentence(type: string, payload: Payload): string {
  const fx = buildEffectPreview(type, payload);
  const who = fx.recipients.length > 0 ? ` (do: ${fx.recipients.join(', ')})` : '';
  return `Po zatwierdzeniu: ${fx.action.charAt(0).toLocaleLowerCase('pl-PL')}${fx.action.slice(1)}${who}. ${fx.reversibility}`;
}

const KEY_LABEL: Record<string, string> = {
  recipient: 'Odbiorca', iban: 'Numer konta', amount: 'Kwota', currency: 'Waluta', title: 'Tytuł', subject: 'Temat', body: 'Treść', to: 'Do', cc: 'Kopia',
  description: 'Opis', due: 'Termin', vendor: 'Dostawca', amount_minor: 'Kwota (grosze)',
};

export function keyLabel(key: string): string {
  const hit = KEY_LABEL[key];
  if (hit) return hit;
  const t = key.replace(/_/g, ' ');
  return t.charAt(0).toLocaleUpperCase('pl-PL') + t.slice(1);
}

export function valueText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(valueText).join(', ');
  if (typeof v === 'object') return Object.entries(v as Payload).map(([k, x]) => `${keyLabel(k)}: ${valueText(x)}`).join('; ');
  return String(v);
}

/** Dane zrodlowe jako pary etykieta-wartosc zamiast surowego JSON. */
export function sourceRows(payload: Payload): { label: string; value: string }[] {
  return Object.entries(payload).map(([k, v]) => ({ label: keyLabel(k), value: valueText(v) }));
}
