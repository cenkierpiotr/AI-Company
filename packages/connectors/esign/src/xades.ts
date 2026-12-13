import { createHash, createPrivateKey, createSign, createVerify, X509Certificate } from 'node:crypto';

const DS = 'http://www.w3.org/2000/09/xmldsig#';
const XADES = 'http://uri.etsi.org/01903/v1.3.2#';
const C14N = 'http://www.w3.org/2001/10/xml-exc-c14n#';
const SIGNED_PROPS_TYPE = 'http://uri.etsi.org/01903#SignedProperties';

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const b64 = (b: Buffer): string => b.toString('base64');
const sha256 = (b: Buffer | string): Buffer => createHash('sha256').update(b).digest();

export interface XadesInput {
  /** Nazwa dokumentu (URI odniesienia, detached). */
  docName: string;
  docBytes: Buffer;
  keyPem: string;
  certPem: string;
  /** Wstrzykiwany czas podpisu (ISO, UTC). */
  signingTime: string;
  /** Identyfikator podpisu (unikalny w pliku). */
  id: string;
}

function algs(keyPem: string): { sigUri: string; sign: (data: string) => Buffer } {
  const key = createPrivateKey(keyPem);
  if (key.asymmetricKeyType === 'rsa') {
    return { sigUri: 'http://www.w3.org/2001/04/xmldsig-more#rsa-sha256', sign: (d) => createSign('sha256').update(d).sign(key) };
  }
  if (key.asymmetricKeyType === 'ec') {
    return { sigUri: 'http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256', sign: (d) => createSign('sha256').update(d).sign({ key, dsaEncoding: 'ieee-p1363' }) };
  }
  throw new Error('xades: obslugiwane klucze RSA i EC');
}

function certInfo(certPem: string): { der: Buffer; issuer: string; serialDec: string; b64: string } {
  const c = new X509Certificate(certPem);
  const der = c.raw;
  return {
    der,
    issuer: c.issuer.split('\n').reverse().join(','),
    serialDec: BigInt(`0x${c.serialNumber}`).toString(10),
    b64: b64(der),
  };
}

// Elementy sa emitowane od razu w postaci kanonicznej (exc-c14n): brak bialych znakow miedzy znacznikami,
// deklaracje przestrzeni nazw na elemencie, atrybuty w porzadku alfabetycznym, brak pustych elementow samozamykajacych.
function signedProperties(id: string, time: string, c: ReturnType<typeof certInfo>): string {
  return (
    `<xades:SignedProperties xmlns:ds="${DS}" xmlns:xades="${XADES}" Id="xades-${esc(id)}">` +
    `<xades:SignedSignatureProperties><xades:SigningTime>${esc(time)}</xades:SigningTime>` +
    `<xades:SigningCertificateV2><xades:Cert><xades:CertDigest><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod>` +
    `<ds:DigestValue>${b64(sha256(c.der))}</ds:DigestValue></xades:CertDigest>` +
    `<xades:IssuerSerial><ds:X509IssuerName>${esc(c.issuer)}</ds:X509IssuerName><ds:X509SerialNumber>${c.serialDec}</ds:X509SerialNumber></xades:IssuerSerial>` +
    `</xades:Cert></xades:SigningCertificateV2></xades:SignedSignatureProperties></xades:SignedProperties>`
  );
}

function signedInfo(sigUri: string, docName: string, docDigest: string, propsId: string, propsDigest: string): string {
  return (
    `<ds:SignedInfo xmlns:ds="${DS}"><ds:CanonicalizationMethod Algorithm="${C14N}"></ds:CanonicalizationMethod>` +
    `<ds:SignatureMethod Algorithm="${sigUri}"></ds:SignatureMethod>` +
    `<ds:Reference URI="${esc(encodeURI(docName))}"><ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${docDigest}</ds:DigestValue></ds:Reference>` +
    `<ds:Reference Type="${SIGNED_PROPS_TYPE}" URI="#${propsId}"><ds:Transforms><ds:Transform Algorithm="${C14N}"></ds:Transform></ds:Transforms>` +
    `<ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"></ds:DigestMethod><ds:DigestValue>${propsDigest}</ds:DigestValue></ds:Reference></ds:SignedInfo>`
  );
}

/**
 * Podpis XAdES-BES (detached) dokumentu. Bez znacznika czasu (T) i danych walidacyjnych (LT), wiec to NIE jest
 * podpis kwalifikowany do archiwizacji; kwalifikowanym staje sie dopiero z certyfikatem kwalifikowanym i walidacja zewnetrzna.
 */
export function signXadesBes(i: XadesInput): string {
  const { sigUri, sign } = algs(i.keyPem);
  const c = certInfo(i.certPem);
  const props = signedProperties(i.id, i.signingTime, c);
  const propsId = `xades-${esc(i.id)}`;
  const si = signedInfo(sigUri, i.docName, b64(sha256(i.docBytes)), propsId, b64(sha256(props)));
  const sig = b64(sign(si));
  return (
    `<?xml version="1.0" encoding="UTF-8"?>` +
    `<ds:Signature xmlns:ds="${DS}" Id="sig-${esc(i.id)}">${si}<ds:SignatureValue>${sig}</ds:SignatureValue>` +
    `<ds:KeyInfo><ds:X509Data><ds:X509Certificate>${c.b64}</ds:X509Certificate></ds:X509Data></ds:KeyInfo>` +
    `<ds:Object><xades:QualifyingProperties xmlns:xades="${XADES}" Target="#sig-${esc(i.id)}">${props}</xades:QualifyingProperties></ds:Object></ds:Signature>`
  );
}

export interface XadesVerifyResult {
  ok: boolean;
  reason?: string;
}

/** Weryfikacja wlasna (nie zastepuje zewnetrznego walidatora): skroty, podpis, zgodnosc certyfikatu z CertDigest. */
export function verifyXadesBes(xml: string, docBytes: Buffer): XadesVerifyResult {
  const pick = (re: RegExp): string | null => re.exec(xml)?.[1] ?? null;
  const si = /<ds:SignedInfo[\s\S]*?<\/ds:SignedInfo>/.exec(xml)?.[0];
  const props = /<xades:SignedProperties[\s\S]*?<\/xades:SignedProperties>/.exec(xml)?.[0];
  const sigVal = pick(/<ds:SignatureValue>([^<]+)<\/ds:SignatureValue>/);
  const certB64 = pick(/<ds:X509Certificate>([^<]+)<\/ds:X509Certificate>/);
  if (!si || !props || !sigVal || !certB64) return { ok: false, reason: 'niekompletna struktura' };
  const digests = [...si.matchAll(/<ds:DigestValue>([^<]+)<\/ds:DigestValue>/g)].map((m) => m[1]);
  if (digests[0] !== b64(sha256(docBytes))) return { ok: false, reason: 'skrot dokumentu niezgodny' };
  if (digests[1] !== b64(sha256(props))) return { ok: false, reason: 'skrot SignedProperties niezgodny' };
  const cert = new X509Certificate(Buffer.from(certB64, 'base64'));
  if (!props.includes(`<ds:DigestValue>${b64(sha256(cert.raw))}</ds:DigestValue>`)) return { ok: false, reason: 'CertDigest niezgodny z certyfikatem' };
  const pub = cert.publicKey;
  const isEc = pub.asymmetricKeyType === 'ec';
  const v = createVerify('sha256').update(si);
  const good = v.verify(isEc ? { key: pub, dsaEncoding: 'ieee-p1363' } : pub, Buffer.from(sigVal, 'base64'));
  return good ? { ok: true } : { ok: false, reason: 'podpis nieprawidlowy' };
}
