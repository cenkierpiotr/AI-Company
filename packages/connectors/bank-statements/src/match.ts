import type { StatementEntry } from './types.js';

export interface OpenReceivable {
  id: string;
  invoiceNumber: string;
  nip?: string;
  amountMinor: bigint;
  currency: string;
  contractorName?: string;
}

export type MatchConfidence = 'high' | 'medium' | 'low';

/** Propozycja dopasowania. Nigdy nie jest ksiegowaniem: wymaga akceptacji czlowieka (autoPost zawsze false). */
export interface MatchProposal {
  entryIndex: number;
  entryDedupKey: string;
  receivableId: string;
  confidence: MatchConfidence;
  score: number;
  reasons: string[];
  /** Roznica wplyw - naleznosc (minor); != 0 oznacza niedoplate/nadplate. */
  diffMinor: bigint;
  autoPost: false;
}

const alnum = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]/g, '');

export function isValidNip(nip: string): boolean {
  const d = nip.replace(/\D/g, '');
  if (!/^\d{10}$/.test(d)) return false;
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const s = w.reduce((a, x, i) => a + x * Number(d[i]), 0) % 11;
  return s !== 10 && s === Number(d[9]);
}

function titleHasInvoice(haystack: string, invoice: string): boolean {
  const inv = alnum(invoice);
  if (inv.length < 4) return false; // zbyt krotki numer = zbyt wiele falszywych trafien
  const h = alnum(haystack);
  let from = 0;
  for (;;) {
    const i = h.indexOf(inv, from);
    if (i < 0) return false;
    // numer nie moze byc fragmentem dluzszego ciagu cyfr (FV/1/2026 vs FV/11/2026 po normalizacji)
    const next = h[i + inv.length];
    const prev = h[i - 1];
    const digitBound = !(next && /\d/.test(next) && /\d/.test(inv[inv.length - 1]!)) && !(prev && /\d/.test(prev) && /\d/.test(inv[0]!));
    if (digitBound) return true;
    from = i + 1;
  }
}

function titleHasNip(haystack: string, nip: string): boolean {
  const n = nip.replace(/\D/g, '');
  if (!isValidNip(n)) return false;
  return haystack.replace(/[\s-]/g, '').includes(n);
}

/**
 * Reguly: wplyw (credit) + waluta zgodna jest warunkiem koniecznym.
 * numer faktury w tytule +50, kwota rowna +35, NIP w tytule/kontrahencie +15.
 * high: numer + kwota; medium: numer (czesciowa platnosc) lub kwota + NIP; low: sama unikalna kwota.
 * Tytul to tekst nieufny: uzywany tylko do wyszukiwania, nigdy nie wykonywany ani wstrzykiwany do promptu.
 */
export function matchEntries(entries: StatementEntry[], open: OpenReceivable[], opts: { maxPerEntry?: number } = {}): MatchProposal[] {
  const max = opts.maxPerEntry ?? 3;
  const out: MatchProposal[] = [];
  entries.forEach((e, entryIndex) => {
    if (e.direction !== 'credit') return;
    const hay = `${e.title} ${e.counterparty} ${e.endToEndId ?? ''}`;
    const cands: MatchProposal[] = [];
    for (const r of open) {
      if (r.currency !== e.currency) continue;
      const reasons: string[] = [];
      let score = 0;
      const inv = titleHasInvoice(hay, r.invoiceNumber);
      const amountEq = e.amountMinor === r.amountMinor;
      const nip = r.nip ? titleHasNip(hay, r.nip) : false;
      if (inv) {
        score += 50;
        reasons.push('numer faktury w tytule');
      }
      if (amountEq) {
        score += 35;
        reasons.push('kwota rowna naleznosci');
      }
      if (nip) {
        score += 15;
        reasons.push('NIP kontrahenta w tytule');
      }
      let confidence: MatchConfidence | null = null;
      if (inv && amountEq) confidence = 'high';
      else if (inv || (amountEq && nip)) confidence = 'medium';
      else if (amountEq) confidence = 'low';
      if (!confidence) continue;
      cands.push({ entryIndex, entryDedupKey: e.dedupKey, receivableId: r.id, confidence, score, reasons, diffMinor: e.amountMinor - r.amountMinor, autoPost: false });
    }
    // sama kwota bez innych sygnalow: tylko gdy jest dokladnie jeden kandydat (inaczej niejednoznaczne)
    const strong = cands.filter((c) => c.confidence !== 'low');
    const lows = cands.filter((c) => c.confidence === 'low');
    const picked = [...strong, ...(strong.length === 0 && lows.length === 1 ? lows : [])];
    picked.sort((a, b) => b.score - a.score || a.receivableId.localeCompare(b.receivableId));
    out.push(...picked.slice(0, max));
  });
  return out;
}
