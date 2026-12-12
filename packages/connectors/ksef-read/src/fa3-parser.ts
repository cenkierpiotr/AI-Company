import type { CorrectionRef, InvoiceKind, InvoiceLine, ParsedInvoice, Party, VatBucket } from './types.js';
import { child, children, parseXml, textOf, XmlParseError, type XmlNode } from './xml.js';

export interface Fa3FieldError {
  field: string;
  message: string;
}

export class Fa3ParseError extends Error {
  constructor(public readonly fieldErrors: Fa3FieldError[]) {
    super(`faktura FA(3) niepoprawna: ${fieldErrors.map((e) => `${e.field}: ${e.message}`).join('; ')}`);
    this.name = 'Fa3ParseError';
  }
}

const KINDS: readonly InvoiceKind[] = ['VAT', 'KOR', 'ZAL', 'ROZ', 'UPR', 'KOR_ZAL', 'KOR_ROZ'];
// Pary (podstawa, VAT) wg FA(3): P_13_x / P_14_x oraz stawka.
// Pola bez kwoty VAT w XSD (0%, zw, np) maja null w miejscu P_14_x (XSD FA(3) 1-0E nie zna P_14_6/P_14_7).
const VAT_FIELDS: readonly [string, string | null, string][] = [
  ['P_13_1', 'P_14_1', '23'],
  ['P_13_2', 'P_14_2', '8'],
  ['P_13_3', 'P_14_3', '5'],
  ['P_13_4', 'P_14_4', 'ryczalt'],
  ['P_13_6_1', null, '0'],
  ['P_13_6_2', null, '0'],
  ['P_13_6_3', null, '0'],
  ['P_13_7', null, 'zw'],
  ['P_13_8', null, 'np'],
  ['P_13_9', null, 'np'],
];

/** "-1234.50" -> -123450 (grosze) bez float. Zwraca undefined dla niepoprawnego zapisu. */
export function toMinor(s: string | undefined): number | undefined {
  if (s === undefined) return undefined;
  const m = /^(-?)(\d+)(?:\.(\d{1,2}))?$/.exec(s.trim());
  if (!m) return undefined;
  const v = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0') || '0');
  if (!Number.isSafeInteger(v)) return undefined;
  return m[1] === '-' ? -v : v;
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;

export function parseFa3(xml: string, ksefNumber: string | null = null): ParsedInvoice {
  const errors: Fa3FieldError[] = [];
  const need = (field: string, v: string | undefined): string => {
    if (v === undefined) errors.push({ field, message: 'brak wymaganego pola' });
    return v ?? '';
  };
  let root: XmlNode;
  try {
    root = parseXml(xml);
  } catch (e) {
    if (e instanceof XmlParseError) throw new Fa3ParseError([{ field: 'xml', message: e.message }]);
    throw e;
  }
  if (root.name !== 'Faktura') throw new Fa3ParseError([{ field: 'xml', message: 'element glowny to nie Faktura' }]);

  const fa = child(root, 'Fa');
  if (!fa) throw new Fa3ParseError([{ field: 'Fa', message: 'brak sekcji Fa' }]);

  const party = (tag: string): Party => {
    const p = child(root, tag);
    const id = child(p, 'DaneIdentyfikacyjne');
    const nip = textOf(child(id, 'NIP')) ?? null;
    if (nip !== null && !/^\d{10}$/.test(nip)) errors.push({ field: `${tag}.NIP`, message: 'NIP musi miec 10 cyfr' });
    return { nip, name: need(`${tag}.Nazwa`, textOf(child(id, 'Nazwa'))) };
  };
  const seller = party('Podmiot1');
  const buyer = party('Podmiot2');
  if (seller.nip === null) errors.push({ field: 'Podmiot1.NIP', message: 'brak wymaganego pola' });

  const number = need('Fa.P_2', textOf(child(fa, 'P_2')));
  const issueDate = need('Fa.P_1', textOf(child(fa, 'P_1')));
  if (issueDate && !DATE.test(issueDate)) errors.push({ field: 'Fa.P_1', message: 'data w formacie YYYY-MM-DD' });
  const saleDate = textOf(child(fa, 'P_6')) ?? null;
  const currency = need('Fa.KodWaluty', textOf(child(fa, 'KodWaluty')));

  const kindRaw = need('Fa.RodzajFaktury', textOf(child(fa, 'RodzajFaktury')));
  const kind = (KINDS as readonly string[]).includes(kindRaw) ? (kindRaw as InvoiceKind) : 'VAT';
  if (kindRaw && !(KINDS as readonly string[]).includes(kindRaw)) {
    errors.push({ field: 'Fa.RodzajFaktury', message: `nieznany rodzaj ${kindRaw}` });
  }

  const money = (field: string, v: string | undefined, required: boolean): number | undefined => {
    if (v === undefined) {
      if (required) errors.push({ field, message: 'brak wymaganego pola' });
      return undefined;
    }
    const n = toMinor(v);
    if (n === undefined) errors.push({ field, message: 'niepoprawna kwota' });
    return n;
  };

  const vat: VatBucket[] = [];
  for (const [nf, vf, rate] of VAT_FIELDS) {
    const net = money(`Fa.${nf}`, textOf(child(fa, nf)), false);
    if (net === undefined) continue;
    const vv = vf === null ? 0 : (money(`Fa.${vf}`, textOf(child(fa, vf)), false) ?? 0);
    vat.push({ rate, netMinor: net, vatMinor: vv });
  }
  const gross = money('Fa.P_15', textOf(child(fa, 'P_15')), true) ?? 0;
  const netMinor = vat.reduce((a, b) => a + b.netMinor, 0);
  const vatMinor = vat.reduce((a, b) => a + b.vatMinor, 0);
  if (vat.length > 0 && netMinor + vatMinor !== gross && kind !== 'ZAL' && kind !== 'KOR_ZAL') {
    errors.push({ field: 'Fa.P_15', message: 'suma netto i VAT nie zgadza sie z kwota brutto' });
  }

  const lines: InvoiceLine[] = children(fa, 'FaWiersz').map((w, i) => {
    const no = Number(textOf(child(w, 'NrWierszaFa')) ?? i + 1);
    const lineNet = money(`FaWiersz[${i}].P_11`, textOf(child(w, 'P_11')), true) ?? 0;
    return {
      no,
      name: need(`FaWiersz[${i}].P_7`, textOf(child(w, 'P_7'))),
      quantity: textOf(child(w, 'P_8B')) ?? null,
      unitNetMinor: money(`FaWiersz[${i}].P_9A`, textOf(child(w, 'P_9A')), false) ?? null,
      netMinor: lineNet,
      rate: textOf(child(w, 'P_12')) ?? '',
    };
  });

  const pay = child(fa, 'Platnosc');
  const bankAccounts = children(pay, 'RachunekBankowy')
    .map((r) => textOf(child(r, 'NrRB'))?.replace(/\s/g, ''))
    .filter((x): x is string => x !== undefined);
  for (const a of bankAccounts) {
    if (!/^\d{26}$/.test(a)) errors.push({ field: 'Platnosc.NrRB', message: 'rachunek musi miec 26 cyfr (NRB)' });
  }
  const dueDates = children(pay, 'TerminPlatnosci')
    .map((t) => textOf(child(t, 'Termin')))
    .filter((x): x is string => x !== undefined);

  let correction: CorrectionRef | null = null;
  if (kind === 'KOR' || kind === 'KOR_ZAL' || kind === 'KOR_ROZ') {
    const d = child(fa, 'DaneFaKorygowanej');
    if (!d) errors.push({ field: 'Fa.DaneFaKorygowanej', message: 'korekta wymaga danych faktury korygowanej' });
    else {
      correction = {
        correctedNumber: need('DaneFaKorygowanej.NrFaKorygowanej', textOf(child(d, 'NrFaKorygowanej'))),
        correctedIssueDate: need('DaneFaKorygowanej.DataWystFaKorygowanej', textOf(child(d, 'DataWystFaKorygowanej'))),
        correctedKsefNumber: textOf(child(d, 'NrKSeFFaKorygowanej')) ?? null,
      };
    }
  }

  if (errors.length > 0) throw new Fa3ParseError(errors);
  return {
    ksefNumber,
    kind,
    number,
    issueDate,
    saleDate,
    currency,
    seller,
    buyer,
    vat,
    netMinor,
    vatMinor,
    grossMinor: gross,
    lines,
    bankAccounts,
    dueDates,
    correction,
  };
}
