import { createHash } from 'node:crypto';
import type { ParsedInvoice } from '@acos/ksef-read';

// M3-T02: kanoniczna faktura wspolna dla KSeF (zrodlo prawdy) i IMAP/PDF (pomocniczo).
export type IngestSource = 'ksef' | 'file' | 'imap' | 'pdf';
export type CanonicalKind = 'vat' | 'correction' | 'advance';
export type Taint = 'trusted' | 'internal' | 'untrusted';

export interface CanonicalLine {
  no: number;
  name: string;
  netMinor: number;
  rate: string;
}

export interface CanonicalInvoice {
  source: IngestSource;
  ksefNumber: string | null;
  kind: CanonicalKind;
  number: string;
  /** YYYY-MM-DD; null dla odczytu z IMAP/PDF (schemat ekstrakcji nie zwraca daty wystawienia). */
  issueDate: string | null;
  /** NIP sprzedawcy; null dla odczytu z IMAP/PDF. */
  nip: string | null;
  vendorName: string | null;
  currency: string;
  netMinor: number | null;
  vatMinor: number | null;
  grossMinor: number;
  dueDate: string | null;
  lines: CanonicalLine[];
  correction: { number: string; issueDate: string; ksefNumber: string | null } | null;
}

export const isAuxSource = (s: IngestSource): boolean => s === 'imap' || s === 'pdf';

/** Taint dziedziczony ze zrodla: KSeF i plik to dane systemowe, IMAP i PDF zawsze untrusted. */
export const taintOf = (s: IngestSource): Taint => (isAuxSource(s) ? 'untrusted' : 'internal');

/** Zrodlo w koperci zdarzenia; prefiks `email:`/`pdf:` oznacza untrusted, `system:` internal. */
export const taintSourceOf = (s: IngestSource): string =>
  s === 'imap' ? 'email:imap' : s === 'pdf' ? 'pdf:upload' : `system:${s === 'file' ? 'ksef-xml-file' : 'ksef'}`;

const KIND: Record<ParsedInvoice['kind'], CanonicalKind> = {
  VAT: 'vat',
  KOR: 'correction',
  KOR_ZAL: 'correction',
  KOR_ROZ: 'correction',
  ZAL: 'advance',
  ROZ: 'vat',
  UPR: 'vat',
};

export function fromParsed(p: ParsedInvoice, source: 'ksef' | 'file'): CanonicalInvoice {
  return {
    source,
    ksefNumber: p.ksefNumber,
    kind: KIND[p.kind],
    number: p.number,
    issueDate: p.issueDate,
    nip: p.seller.nip,
    vendorName: p.seller.name,
    currency: p.currency,
    netMinor: p.netMinor,
    vatMinor: p.vatMinor,
    grossMinor: p.grossMinor,
    dueDate: p.dueDates[0] ?? null,
    lines: p.lines.map((l) => ({ no: l.no, name: l.name, netMinor: l.netMinor, rate: l.rate })),
    correction: p.correction
      ? { number: p.correction.correctedNumber, issueDate: p.correction.correctedIssueDate, ksefNumber: p.correction.correctedKsefNumber }
      : null,
  };
}

const sha = (s: string): string => createHash('sha256').update(s, 'utf8').digest('hex');
export const sha256Hex = (data: string | Uint8Array): string => createHash('sha256').update(data).digest('hex');

/** Klucz deduplikacji: sha256(NIP|numer|brutto|data); dla rekordu pomocniczego sha256(AUX|dostawca|numer|brutto). */
export function dedupKey(inv: CanonicalInvoice): string {
  if (isAuxSource(inv.source)) return sha(['AUX', (inv.vendorName ?? '').trim().toLowerCase(), inv.number.trim(), inv.grossMinor].join('|'));
  return sha([inv.nip ?? '', inv.number.trim(), inv.grossMinor, inv.issueDate ?? ''].join('|'));
}
