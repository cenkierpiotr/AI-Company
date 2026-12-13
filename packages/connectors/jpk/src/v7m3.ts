// Generator ewidencji JPK_V7M(3) wg XSD https://crd.gov.pl/wzor/2025/12/19/14090/schemat.xsd (odczyt 2026-12-12).
// Plik zawiera Naglowek, Podmiot1 i Ewidencje. Sekcja Deklaracja (minOccurs=0 w XSD) NIE jest generowana:
// deklaracje VAT-7 liczy i sklada ksiegowy poza systemem. JPK_V7K(3) poza zakresem.
import { z } from 'zod';
import { JpkError, PERIOD_RE } from './index.js';

export const V7M3_NAMESPACE = 'http://crd.gov.pl/wzor/2025/12/19/14090/';
export const V7M3_SCHEMA_VERSION = '1-0E';
export const V7M3_FIRST_PERIOD = '2026-02';

const Nip = z.string().regex(/^\d{10}$/);
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const V7m3EntrySchema = z.strictObject({
  docNo: z.string().min(1).max(256),
  counterpartyNip: Nip,
  counterpartyName: z.string().min(1).max(256),
  issueDate: IsoDate,
  netMinor: z.number().int(),
  vatMinor: z.number().int(),
  side: z.enum(['sales', 'purchase']),
});
export const V7m3PayloadSchema = z.strictObject({ entries: z.array(V7m3EntrySchema).max(5000) });
export type V7m3Payload = z.infer<typeof V7m3PayloadSchema>;

export interface V7m3Taxpayer {
  nip: string;
  fullName: string;
  email: string;
  /** Kod urzedu skarbowego (4 cyfry). */
  officeCode: string;
  systemName?: string;
}

export const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Kwoty w groszach -> decimal z 2 miejscami (TKwotowy). */
export function formatKwota(minor: number): string {
  const neg = minor < 0;
  const a = Math.abs(minor);
  return `${neg ? '-' : ''}${Math.floor(a / 100)}.${String(a % 100).padStart(2, '0')}`;
}

/** Pole kwoty netto/VAT wg stawki wyliczonej z proporcji; inna stawka = INVALID_PAYLOAD (nie zgadujemy). */
function rateFields(net: number, vat: number, side: 'sales' | 'purchase'): Array<[string, number]> {
  if (net === 0 && vat === 0) throw new JpkError('INVALID_PAYLOAD', 'wiersz zerowy');
  const pairs: Array<[number, string, string, string, string]> = [
    [0, 'K_13', 'K_13', 'K_43', 'K_43'],
    [5, 'K_15', 'K_16', 'K_42', 'K_43'],
    [8, 'K_17', 'K_18', 'K_42', 'K_43'],
    [23, 'K_19', 'K_20', 'K_42', 'K_43'],
  ];
  for (const [rate, sn, sv, pn, pv] of pairs) {
    const expected = Math.round((net * rate) / 100);
    if (Math.abs(vat - expected) <= 1) {
      if (rate === 0) {
        if (side === 'purchase') throw new JpkError('INVALID_PAYLOAD', 'zakup 0% nie wchodzi do ewidencji naliczonego');
        return [['K_13', net]];
      }
      return side === 'sales'
        ? [[sn, net], [sv, vat]]
        : [[pn, net], [pv, vat]];
    }
  }
  throw new JpkError('INVALID_PAYLOAD', 'nieobslugiwana stawka VAT (obslugiwane 0, 5, 8, 23)');
}

export function buildJpkV7m3(period: string, payload: unknown, tp: V7m3Taxpayer, now: Date): { xml: string; salesCount: number; purchaseCount: number } {
  if (!PERIOD_RE.test(period)) throw new JpkError('INVALID_PERIOD', 'okres RRRR-MM');
  if (period < V7M3_FIRST_PERIOD) throw new JpkError('INVALID_PERIOD', 'JPK_V7M(3) obowiazuje od okresu 2026-02');
  const p = V7m3PayloadSchema.safeParse(payload);
  if (!p.success) throw new JpkError('INVALID_PAYLOAD', 'payload JPK niezgodny ze schematem');
  if (!/^\d{10}$/.test(tp.nip) || !/^\d{4}$/.test(tp.officeCode)) throw new JpkError('INVALID_PAYLOAD', 'NIP/kod urzedu podatnika');
  const [year, month] = period.split('-') as [string, string];
  const sales = p.data.entries.filter((e) => e.side === 'sales');
  const purchases = p.data.entries.filter((e) => e.side === 'purchase');

  const salesXml: string[] = [];
  let salesTax = 0;
  sales.forEach((e, i) => {
    const f = rateFields(e.netMinor, e.vatMinor, 'sales');
    salesTax += e.vatMinor;
    salesXml.push(
      `<SprzedazWiersz><LpSprzedazy>${i + 1}</LpSprzedazy><NrKontrahenta>${e.counterpartyNip}</NrKontrahenta>` +
        `<NazwaKontrahenta>${xmlEscape(e.counterpartyName)}</NazwaKontrahenta><DowodSprzedazy>${xmlEscape(e.docNo)}</DowodSprzedazy>` +
        `<DataWystawienia>${e.issueDate}</DataWystawienia>${f.map(([k, v]) => `<${k}>${formatKwota(v)}</${k}>`).join('')}</SprzedazWiersz>`,
    );
  });
  const purchaseXml: string[] = [];
  let purchaseTax = 0;
  purchases.forEach((e, i) => {
    const f = rateFields(e.netMinor, e.vatMinor, 'purchase');
    purchaseTax += e.vatMinor;
    purchaseXml.push(
      `<ZakupWiersz><LpZakupu>${i + 1}</LpZakupu><NrDostawcy>${e.counterpartyNip}</NrDostawcy>` +
        `<NazwaDostawcy>${xmlEscape(e.counterpartyName)}</NazwaDostawcy><DowodZakupu>${xmlEscape(e.docNo)}</DowodZakupu>` +
        `<DataZakupu>${e.issueDate}</DataZakupu>${f.map(([k, v]) => `<${k}>${formatKwota(v)}</${k}>`).join('')}</ZakupWiersz>`,
    );
  });

  const sys = tp.systemName ? `<NazwaSystemu>${xmlEscape(tp.systemName)}</NazwaSystemu>` : '';
  const ewidencja =
    salesXml.length + purchaseXml.length === 0
      ? ''
      : `<Ewidencja>${salesXml.join('')}<SprzedazCtrl><LiczbaWierszySprzedazy>${sales.length}</LiczbaWierszySprzedazy>` +
        `<PodatekNalezny>${formatKwota(salesTax)}</PodatekNalezny></SprzedazCtrl>${purchaseXml.join('')}` +
        `<ZakupCtrl><LiczbaWierszyZakupow>${purchases.length}</LiczbaWierszyZakupow><PodatekNaliczony>${formatKwota(purchaseTax)}</PodatekNaliczony></ZakupCtrl></Ewidencja>`;
  const xml =
    `<?xml version="1.0" encoding="UTF-8"?>\n<JPK xmlns="${V7M3_NAMESPACE}" xmlns:etd="http://crd.gov.pl/xml/schematy/dziedzinowe/mf/2022/09/13/eD/DefinicjeTypy/">` +
    `<Naglowek><KodFormularza kodSystemowy="JPK_V7M (3)" wersjaSchemy="${V7M3_SCHEMA_VERSION}">JPK_VAT</KodFormularza><WariantFormularza>3</WariantFormularza>` +
    `<DataWytworzeniaJPK>${now.toISOString().replace(/\.\d{3}Z$/, 'Z')}</DataWytworzeniaJPK>${sys}<CelZlozenia poz="P_7">1</CelZlozenia>` +
    `<KodUrzedu>${tp.officeCode}</KodUrzedu><Rok>${year}</Rok><Miesiac>${Number(month)}</Miesiac></Naglowek>` +
    `<Podmiot1 rola="Podatnik"><OsobaNiefizyczna><NIP>${tp.nip}</NIP><PelnaNazwa>${xmlEscape(tp.fullName)}</PelnaNazwa><Email>${xmlEscape(tp.email)}</Email></OsobaNiefizyczna></Podmiot1>` +
    `${ewidencja}</JPK>`;
  return { xml, salesCount: sales.length, purchaseCount: purchases.length };
}
