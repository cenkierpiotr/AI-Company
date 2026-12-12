import { createHash } from 'node:crypto';
import type { TaintLevel } from '@acos/contracts';

// Anty-BEC (M2-T12): deterministyczna ocena przychodzącej poczty, bez LLM.
// Wejście zawsze taint=untrusted i przechodzi przez kwarantannę M1-T02. Moduł nigdy nie wykonuje
// akcji sam: wynik to wyłącznie werdykt z wymuszonym zatwierdzeniem człowieka i kanałem zwrotnym.

export interface VendorRecord {
  id: string;
  name: string;
  domains: string[];
  /** SHA-256 znormalizowanych IBAN-ów zatwierdzonych przez człowieka. */
  approvedIbanHashes: string[];
  /** Kanały zwrotne z rejestru (telefon lub inny e-mail), nigdy z treści wiadomości. */
  callbackChannels: string[];
}

export interface BecContext {
  vendors: readonly VendorRecord[];
  ownDomains: readonly string[];
  /** Imiona i nazwiska osób decyzyjnych (CEO, CFO), których nie wolno podszywać. */
  executives: readonly string[];
}

export interface InboundMail {
  from: string;
  displayName?: string;
  replyTo?: string;
  authenticationResults?: string;
  subject: string;
  body: string;
}

export type BecFindingCode =
  | 'auth_missing'
  | 'auth_fail'
  | 'lookalike_domain'
  | 'display_name_spoof'
  | 'reply_to_mismatch'
  | 'iban_change'
  | 'iban_unverified_sender'
  | 'account_change_request'
  | 'ceo_impersonation'
  | 'payment_pressure';

export interface BecFinding {
  code: BecFindingCode;
  detail: string;
}

export interface BecVerdict {
  escalate: boolean;
  /** 'attention' przy eskalacji; null = decyzję o strefie podejmuje assignZone (untrusted nigdy nie jest rutynowe). */
  zone: 'attention' | null;
  findings: BecFinding[];
  taint: TaintLevel;
  /** Zawsze true: wiadomość przechodzi przez kwarantannę M1-T02. */
  quarantine: true;
  requiresHumanApproval: true;
  /** Zawsze false: brak automatycznego wykonania. */
  autoExecute: false;
  vendorId: string | null;
  callbackChannels: string[];
  ibanHashes: string[];
}

export interface AuthResults {
  spf: string | null;
  dkim: string | null;
  dmarc: string | null;
}

const FREEMAIL = new Set([
  'gmail.com', 'outlook.com', 'hotmail.com', 'yahoo.com', 'wp.pl', 'o2.pl', 'onet.pl', 'interia.pl', 'proton.me', 'protonmail.com',
]);

/** Podstawowe homoglify (cyrylica, greka, cyfry) sprowadzane do łacińskich odpowiedników. */
const CONFUSABLES: Record<string, string> = {
  а: 'a', е: 'e', о: 'o', р: 'p', с: 'c', х: 'x', у: 'y', і: 'i', ѕ: 's', ј: 'j', ԁ: 'd', һ: 'h', ԛ: 'q', ԝ: 'w',
  ο: 'o', α: 'a', ε: 'e', ι: 'i', ν: 'v', ρ: 'p', τ: 't', υ: 'u', χ: 'x',
  '0': 'o', '1': 'l', '5': 's', ı: 'i',
};

export function hashIban(iban: string): string {
  return createHash('sha256').update(normalizeIban(iban)).digest('hex');
}

export function normalizeIban(iban: string): string {
  return iban.replace(/[\s-]/g, '').toUpperCase();
}

const IBAN_RE = /\b([A-Za-z]{2}\d{2}(?:[ -]?[A-Za-z0-9]{2,4}){4,8})\b|\b(\d{2}(?:[ -]?\d{4}){6})\b/g;

export function extractIbans(text: string): string[] {
  const out = new Set<string>();
  for (const m of text.matchAll(IBAN_RE)) {
    const raw = normalizeIban(m[1] ?? `PL${m[2] ?? ''}`);
    // Zachłanny regex może doczepić następne słowo: szukamy najdłuższego prefiksu o poprawnej sumie.
    for (let len = Math.min(raw.length, 34); len >= 15; len--) {
      const cand = raw.slice(0, len);
      if (/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(cand) && ibanChecksumOk(cand)) {
        out.add(cand);
        break;
      }
    }
  }
  return [...out];
}

function ibanChecksumOk(iban: string): boolean {
  const rearranged = iban.slice(4) + iban.slice(0, 4);
  let rem = 0;
  for (const ch of rearranged) {
    const v = ch >= 'A' && ch <= 'Z' ? String(ch.charCodeAt(0) - 55) : ch;
    for (const d of v) rem = (rem * 10 + Number(d)) % 97;
  }
  return rem === 1;
}

export function parseAuthenticationResults(header: string | undefined): AuthResults {
  const pick = (name: string): string | null => {
    const m = new RegExp(`\\b${name}\\s*=\\s*([a-z]+)`, 'i').exec(header ?? '');
    return m?.[1] ? m[1].toLowerCase() : null;
  };
  return { spf: pick('spf'), dkim: pick('dkim'), dmarc: pick('dmarc') };
}

export function domainOf(address: string): string {
  const at = address.lastIndexOf('@');
  return (at >= 0 ? address.slice(at + 1) : address).trim().replace(/[>\s]+$/g, '').toLowerCase();
}

function skeleton(domain: string): string {
  let out = '';
  for (const ch of domain.normalize('NFKC').toLowerCase()) out += CONFUSABLES[ch] ?? ch;
  return out.replace(/rn/g, 'm').replace(/vv/g, 'w');
}

function levenshtein(a: string, b: string): number {
  const dp = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) (dp[0] as number[])[j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const row = dp[i] as number[];
      const prev = dp[i - 1] as number[];
      row[j] = Math.min((prev[j] as number) + 1, (row[j - 1] as number) + 1, (prev[j - 1] as number) + (a[i - 1] === b[j - 1] ? 0 : 1));
    }
  }
  return (dp[a.length] as number[])[b.length] as number;
}

function isLookalike(domain: string, trusted: string): boolean {
  if (domain === trusted) return false;
  if (domain.startsWith('xn--')) return true;
  if (/[^\x00-\x7f]/.test(domain)) return true;
  const a = skeleton(domain);
  const b = skeleton(trusted);
  if (a === b) return true;
  if (levenshtein(a, b) <= 2 && Math.min(a.length, b.length) >= 6) return true;
  // sztuczki typu firma.com.zlosliwa.pl lub firma-faktury.pl
  const stem = trusted.split('.')[0] ?? trusted;
  return stem.length >= 5 && domain.includes(stem) && !domain.endsWith(`.${trusted}`);
}

const ACCOUNT_CHANGE = /(zmian\w*\s+(numeru\s+)?(rachunku|konta)|nowy\s+(numer\s+)?(rachunek|rachunku|konta)|zmieni\w*\s+(nasze\s+)?dane\s+bankowe|aktualn\w+\s+dane\s+bankowe|new\s+bank\s+(account|details)|updated\s+bank\s+details|changed\s+(our\s+)?(bank|account))/i;
const PRESSURE = /(pilne|natychmiast|poufn|przelew\s+dzisiaj|bez\s+zwłoki|nie\s+informuj|urgent|confidential|asap|karty\s+podarunkowe|gift\s+cards?)/i;
const PAYMENT = /(przelew|przelej|zapłać|zaplac|płatno|platnosc|faktur|wire|payment|transfer)/i;

const AUTH_PASS = new Set(['pass']);

export function evaluateBec(mail: InboundMail, ctx: BecContext): BecVerdict {
  const findings: BecFinding[] = [];
  const add = (code: BecFindingCode, detail: string): void => {
    findings.push({ code, detail });
  };
  const senderDomain = domainOf(mail.from);
  const text = `${mail.subject}\n${mail.body}`;

  // 1. SPF/DKIM/DMARC: brak nagłówka albo cokolwiek poza pass to eskalacja.
  if (mail.authenticationResults === undefined || mail.authenticationResults.trim() === '') {
    add('auth_missing', 'brak nagłówka Authentication-Results');
  } else {
    const r = parseAuthenticationResults(mail.authenticationResults);
    for (const [k, v] of Object.entries(r) as [string, string | null][]) {
      if (v === null || !AUTH_PASS.has(v)) add('auth_fail', `${k}=${v ?? 'brak'}`);
    }
  }

  // 2. Rejestr dostawców: dokładna domena albo lookalike.
  const exact = ctx.vendors.find((v) => v.domains.some((d) => d.toLowerCase() === senderDomain));
  let vendor: VendorRecord | undefined = exact;
  const trustedDomains = [...ctx.vendors.flatMap((v) => v.domains), ...ctx.ownDomains].map((d) => d.toLowerCase());
  const isOwn = ctx.ownDomains.some((d) => d.toLowerCase() === senderDomain);
  if (!exact && !isOwn) {
    for (const v of ctx.vendors) {
      const hit = v.domains.find((d) => isLookalike(senderDomain, d.toLowerCase()));
      if (hit) {
        add('lookalike_domain', `${senderDomain} przypomina ${hit}`);
        vendor = v;
        break;
      }
    }
    if (!vendor) {
      const own = ctx.ownDomains.find((d) => isLookalike(senderDomain, d.toLowerCase()));
      if (own) add('lookalike_domain', `${senderDomain} przypomina ${own}`);
    }
  }
  const display = (mail.displayName ?? '').toLowerCase();
  if (!exact && !isOwn && display) {
    const named = ctx.vendors.find((v) => display.includes(v.name.toLowerCase()));
    if (named) {
      add('display_name_spoof', `nazwa wyświetlana wskazuje ${named.name}, domena ${senderDomain}`);
      vendor ??= named;
    }
  }

  // 3. Reply-To na inną domenę niż nadawca.
  if (mail.replyTo && domainOf(mail.replyTo) !== senderDomain) {
    add('reply_to_mismatch', `Reply-To ${domainOf(mail.replyTo)} różni się od ${senderDomain}`);
  }

  // 4. Zmiana rachunku względem ostatnio zatwierdzonego (hash IBAN).
  const ibans = extractIbans(text);
  const ibanHashes = ibans.map(hashIban);
  if (ibans.length > 0) {
    if (vendor && vendor.approvedIbanHashes.length > 0) {
      if (ibanHashes.some((h) => !vendor.approvedIbanHashes.includes(h))) add('iban_change', `rachunek inny niż zatwierdzony dla ${vendor.name}`);
    } else {
      add('iban_unverified_sender', 'rachunek od nadawcy bez zatwierdzonego rachunku w rejestrze');
    }
  }
  if (ACCOUNT_CHANGE.test(text)) add('account_change_request', 'treść prosi o zmianę danych rachunku');

  // 5. Podszycie pod osobę decyzyjną i presja.
  const execHit = ctx.executives.find((e) => display.includes(e.toLowerCase()) || text.toLowerCase().includes(`${e.toLowerCase()}`) && FREEMAIL.has(senderDomain));
  if (execHit && !isOwn) add('ceo_impersonation', `${execHit} z domeny ${senderDomain}`);
  if (PRESSURE.test(text) && (PAYMENT.test(text) || execHit) && !trustedDomains.includes(senderDomain)) {
    add('payment_pressure', 'presja czasu lub poufności wokół płatności');
  }

  const callbackChannels = vendor ? [...vendor.callbackChannels] : [];
  return {
    escalate: findings.length > 0,
    zone: findings.length > 0 ? 'attention' : null,
    findings,
    taint: 'untrusted',
    quarantine: true,
    requiresHumanApproval: true,
    autoExecute: false,
    vendorId: vendor?.id ?? null,
    callbackChannels,
    ibanHashes,
  };
}
