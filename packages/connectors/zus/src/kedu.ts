// K7: generator pliku KEDU (Kolekcja Elektronicznych Dokumentow Ubezpieczeniowych) z deklaracja ZUS DRA.
// Zrodlo formatu: ZUS, "EWD - Specyfikacja We/Wy" v2.25 (2024-12-20) oraz Zalacznik 1 (schemat XML, v2.19),
// https://bip.zus.pl/documents/493361/12629824/WS_2024.12.20_M0704_E02_EWD_Specyfikacja_We_Wy_2.25.pdf/6b58d56c-9639-588a-77d8-3f37ba1915ab
// (odczyt 2026-12-12). Plik jest CZESCIOWY: zawiera sekcje I-IV DRA (dane organizacyjne, platnik, liczba
// ubezpieczonych, sumy skladek emerytalna/rentowa). Pozostale sekcje (V-XIII) i pelna zgodnosc z XSD
// kedu_5_6.xsd uzupelnia i waliduje czlowiek w Platniku/PUE przed wyslaniem. Plik nie jest podpisany.
import { createHash } from 'node:crypto';
import { z } from 'zod';

/** Wersja schematu KEDU, na ktorej oparty jest generator (dryf wersji: patrz docs/connectors/zus.md). */
export const API_VERSION = 'KEDU_5_6';
export const KEDU_NAMESPACE = 'http://www.zus.pl/2024/KEDU_5_6';
export const KEDU_SCHEMA_FILE = 'kedu_5_6.xsd';
export const KEDU_DOCS_URL =
  'https://bip.zus.pl/documents/493361/12629824/WS_2024.12.20_M0704_E02_EWD_Specyfikacja_We_Wy_2.25.pdf/6b58d56c-9639-588a-77d8-3f37ba1915ab';

export const PROGRAM_PRODUCER = 'ACOS';
export const PROGRAM_SYMBOL = 'ACOS KEDU';
export const PROGRAM_VERSION = '0.1.0';

const nipChecksumOk = (nip: string): boolean => {
  const w = [6, 5, 7, 2, 3, 4, 5, 6, 7];
  const sum = w.reduce((s, x, i) => s + x * Number(nip[i]), 0) % 11;
  return sum !== 10 && sum === Number(nip[9]);
};

/** Maks. kwota wg wzorca t_Kwota_11 (\d{1,9}\.\d{2}) w groszach. */
const MAX_MINOR = 99_999_999_999;
const minor = z.number().int().min(0).max(MAX_MINOR);

/**
 * Wejscie generatora DRA. Strict: nieznane pola (np. PESEL ubezpieczonych) sa odrzucane.
 * `termCode` i `declarationNo` pochodza z slownikow/zasad ZUS (zasady wypelniania formularzy), dlatego sa wymagane.
 */
export const ZusKeduPayloadSchema = z.strictObject({
  termCode: z.string().regex(/^\d$/),
  declarationNo: z.string().regex(/^\d{2}$/),
  payer: z.strictObject({
    nip: z.string().regex(/^\d{10}$/).refine(nipChecksumOk, 'NIP: bledna suma kontrolna'),
    regon: z.string().regex(/^(\d{9}|\d{14})$/).optional(),
    shortName: z.string().min(1).max(31),
  }),
  insuredCount: z.number().int().min(0).max(999_999),
  /** Stopa na ubezpieczenie wypadkowe w setnych procenta (167 = 1,67%). */
  accidentRateBp: z.number().int().min(0).max(9999).optional(),
  pensionMinor: minor,
  disabilityMinor: minor,
});
export type ZusKeduPayload = z.infer<typeof ZusKeduPayloadSchema>;

export const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

/** Grosze -> "123.45" (wzorzec t_Kwota_11). */
export const formatKwota = (m: number): string => `${Math.floor(m / 100)}.${String(m % 100).padStart(2, '0')}`;
const formatRate = (bp: number): string => `${Math.floor(bp / 100)}.${String(bp % 100).padStart(2, '0')}`;

export interface KeduFile {
  fileName: string;
  xml: string;
  sha256: string;
}

/** Deterministyczny (ten sam okres i tresc = ten sam plik bajt w bajt, w tym id_dokumentu). */
export function buildKeduDra(period: string, payload: ZusKeduPayload): KeduFile {
  const seed = createHash('sha256').update(`${period}|${JSON.stringify(payload)}`).digest('hex');
  const idDokumentu = Number.parseInt(seed.slice(0, 8), 16) % 10_000_000_000; // t_id: do 10 cyfr
  const p = payload;
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<KEDU wersja_schematu="1" xmlns="${KEDU_NAMESPACE}" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="${KEDU_NAMESPACE} ${KEDU_SCHEMA_FILE}">`,
    '  <naglowek.KEDU>',
    '    <program>',
    `      <producent>${xmlEscape(PROGRAM_PRODUCER)}</producent>`,
    `      <symbol>${xmlEscape(PROGRAM_SYMBOL)}</symbol>`,
    `      <wersja>${xmlEscape(PROGRAM_VERSION)}</wersja>`,
    '    </program>',
    '  </naglowek.KEDU>',
    `  <ZUSDRA id_dokumentu="${idDokumentu}">`,
    '    <I>',
    `      <p1>${p.termCode}</p1>`,
    '      <p2>',
    `        <p1>${p.declarationNo}</p1>`,
    `        <p2>${period}</p2>`,
    '      </p2>',
    '    </I>',
    '    <II>',
    `      <p1>${p.payer.nip}</p1>`,
    ...(p.payer.regon ? [`      <p2>${p.payer.regon}</p2>`] : []),
    `      <p6>${xmlEscape(p.payer.shortName)}</p6>`,
    '    </II>',
    '    <III>',
    `      <p1>${p.insuredCount}</p1>`,
    ...(p.accidentRateBp !== undefined ? [`      <p3>${formatRate(p.accidentRateBp)}</p3>`] : []),
    '    </III>',
    '    <IV>',
    `      <p1>${formatKwota(p.pensionMinor)}</p1>`,
    `      <p2>${formatKwota(p.disabilityMinor)}</p2>`,
    `      <p3>${formatKwota(p.pensionMinor + p.disabilityMinor)}</p3>`,
    '    </IV>',
    '  </ZUSDRA>',
    '</KEDU>',
    '',
  ];
  const xml = lines.join('\n');
  return {
    fileName: `KEDU_DRA_${period.replace('-', '')}_${seed.slice(0, 8)}.xml`,
    xml,
    sha256: createHash('sha256').update(xml).digest('hex'),
  };
}
