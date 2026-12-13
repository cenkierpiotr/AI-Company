// K6: protokol bramki e-Deklaracji MF (SOAP 1.1, specyfikacja WE-WY v2.4, odczyt 2026-12-12).
// Zrodlo: https://podatki-arch.mf.gov.pl/media/3615/edek_specyfikacja_we-wy_2-4_www.pdf (prod),
//         https://podatki-arch.mf.gov.pl/media/3616/edek_specyfikacja_we-wy_2-4_test_www.pdf (test).
import { Buffer } from 'node:buffer';

export const API_VERSION = 'e-Deklaracje WE-WY 2.4 (SOAP)';
export const DOCS_URL = 'https://www.podatki.gov.pl/e-deklaracje/dokumentacja-it/';
export const GATE_PROD_URL = 'https://bramka.e-deklaracje.mf.gov.pl';
export const GATE_TEST_URL = 'https://test-bramka.edeklaracje.gov.pl';
export const GATE_PATH = '/uslugi/dokumenty';
export const GATE_XSD_NS = 'https://bramka.e-deklaracje.mf.gov.pl/xsd';
const SOAP_NS = 'http://schemas.xmlsoap.org/soap/envelope/';

export type GateLanguage = 'pl' | 'en' | 'de';
export type GateSignatureType = 'PIT' | 'MPO';

const wrap = (inner: string): string =>
  `<?xml version="1.0" encoding="UTF-8"?><soapenv:Envelope xmlns:soapenv="${SOAP_NS}" xmlns:xsd="${GATE_XSD_NS}"><soapenv:Header/><soapenv:Body>${inner}</soapenv:Body></soapenv:Envelope>`;

const b64 = (doc: string | Uint8Array): string => Buffer.from(doc as string).toString('base64');

function lang(l: GateLanguage | undefined): string {
  if (l === undefined) return '';
  if (l !== 'pl' && l !== 'en' && l !== 'de') throw new Error('language: pl, en lub de');
  return `<xsd:language>${l}</xsd:language>`;
}

/** sendDocument: dokument podpisany XAdES lub PKCS#7 (podpis zalatwia wywolujacy). */
export function buildSendDocumentEnvelope(signedDoc: string | Uint8Array): string {
  return wrap(`<xsd:sendDocument><xsd:document>${b64(signedDoc)}</xsd:document></xsd:sendDocument>`);
}

/** sendUnsignDocument: dokument z <DaneAutoryzujace> lub <DaneAutoryzujaceVAP> jako ostatnim elementem Deklaracji. */
export function buildSendUnsignDocumentEnvelope(
  doc: string | Uint8Array,
  opts: { language?: GateLanguage; signatureType?: GateSignatureType } = {},
): string {
  if (opts.signatureType !== undefined && opts.signatureType !== 'PIT' && opts.signatureType !== 'MPO') {
    throw new Error('signatureType: PIT lub MPO');
  }
  const sig = opts.signatureType ? `<xsd:signatureType>${opts.signatureType}</xsd:signatureType>` : '';
  return wrap(
    `<xsd:sendUnsignDocument><xsd:document>${b64(doc)}</xsd:document>${lang(opts.language)}${sig}</xsd:sendUnsignDocument>`,
  );
}

export const REF_ID_RE = /^[A-Za-z0-9]{8,64}$/;

export function buildRequestUpoEnvelope(refId: string, language?: GateLanguage): string {
  if (!REF_ID_RE.test(refId)) throw new Error('refId: niepoprawny numer referencyjny');
  return wrap(`<xsd:requestUPO><xsd:refId>${refId}</xsd:refId>${lang(language)}</xsd:requestUPO>`);
}

export interface GateReply {
  refId?: string;
  status?: number;
  statusOpis?: string;
  upo?: string;
  fault: boolean;
}

const decode = (s: string): string =>
  s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');

function tag(xml: string, name: string): string | undefined {
  const m = new RegExp(`<(?:[A-Za-z0-9_]+:)?${name}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[A-Za-z0-9_]+:)?${name}>`).exec(xml);
  if (!m) return undefined;
  const v = m[1] ?? '';
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(v);
  return cdata ? (cdata[1] ?? '') : decode(v);
}

/** Parser odpowiedzi SOAP bramki (sendDocument/sendUnsignDocument/requestUPO). Bez zewnetrznych zaleznosci. */
export function parseGateResponse(xml: string): GateReply {
  const fault = /<(?:[A-Za-z0-9_]+:)?Fault[\s>]/.test(xml);
  const statusRaw = tag(xml, 'status');
  const reply: GateReply = { fault };
  const refId = tag(xml, 'refId');
  if (refId !== undefined) reply.refId = refId.trim();
  if (statusRaw !== undefined && /^\s*\d+\s*$/.test(statusRaw)) reply.status = Number(statusRaw);
  const opis = tag(xml, 'statusOpis');
  if (opis !== undefined) reply.statusOpis = opis.trim();
  const upo = tag(xml, 'upo');
  if (upo !== undefined && upo.trim().length > 0) reply.upo = upo;
  return reply;
}

export type GateOutcome = 'accepted' | 'pending' | 'rejected' | 'gate_error' | 'resend';

/** Grupy statusow wg specyfikacji: 1xx blad komunikatu/serwera, 2xx poprawne, 3xx w toku, 4xx odrzucone. */
export function classifyStatus(status: number): GateOutcome {
  if (status === 101 || status === 102) return 'resend';
  if (status >= 100 && status <= 199) return 'gate_error';
  if (status >= 200 && status <= 299) return 'accepted';
  if (status === 300) return 'rejected';
  if (status >= 301 && status <= 399) return 'pending';
  return 'rejected';
}
