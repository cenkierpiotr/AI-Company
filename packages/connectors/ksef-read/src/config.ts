import { X509Certificate, createCipheriv, createHash, publicEncrypt, randomBytes, constants } from 'node:crypto';
import { z } from 'zod';
import type { HttpTransport } from '@acos/connector-sdk';
import type { TokenEncryptor } from './ksef-client.js';

export type KsefEnvName = 'test' | 'demo' | 'prod';

/** Oficjalne hosty KSeF API 2.0 (MF). Baza API: <host>/v2. */
export const KSEF_BASE_URLS: Record<KsefEnvName, string> = {
  test: 'https://api-test.ksef.mf.gov.pl/v2',
  demo: 'https://api-demo.ksef.mf.gov.pl/v2',
  prod: 'https://api.ksef.mf.gov.pl/v2',
};

export interface KsefConfig {
  env: KsefEnvName;
  baseUrl: string;
  contextNip: string;
  /** Sekret, tylko z env. */
  token: string;
}

/**
 * Konfiguracja z env: KSEF_ENV (test|demo|prod, wymagane), KSEF_CONTEXT_NIP, KSEF_TOKEN.
 * KSEF_BASE_URL opcjonalnie nadpisuje host, ale tylko https i tylko *.ksef.mf.gov.pl.
 * Zadnych domyslnych sekretow; brak wartosci = blad.
 */
export function loadKsefConfig(env: Record<string, string | undefined>): KsefConfig {
  const name = env['KSEF_ENV'];
  if (name !== 'test' && name !== 'demo' && name !== 'prod') {
    throw new Error('KSEF_ENV musi byc test, demo albo prod');
  }
  const baseUrl = (env['KSEF_BASE_URL'] ?? KSEF_BASE_URLS[name]).replace(/\/+$/, '');
  assertHttpsKsefUrl(baseUrl);
  const contextNip = env['KSEF_CONTEXT_NIP'] ?? '';
  if (!/^\d{10}$/.test(contextNip)) throw new Error('KSEF_CONTEXT_NIP musi miec 10 cyfr');
  const token = env['KSEF_TOKEN'] ?? '';
  if (token.length < 8) throw new Error('brak KSEF_TOKEN');
  return { env: name, baseUrl, contextNip, token };
}

export function assertHttpsKsefUrl(url: string): void {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    throw new Error('niepoprawny adres KSeF');
  }
  if (u.protocol !== 'https:') throw new Error('KSeF wymaga https');
  if (u.hostname !== 'ksef.mf.gov.pl' && !u.hostname.endsWith('.ksef.mf.gov.pl')) {
    throw new Error('host poza domena ksef.mf.gov.pl');
  }
}

/** Transport na globalnym fetch (wstrzykiwalny dla testow), https wymuszone. */
export function createFetchTransport(baseUrl: string, fetchImpl: typeof fetch = fetch): HttpTransport {
  assertHttpsKsefUrl(baseUrl);
  const base = baseUrl.replace(/\/+$/, '');
  return {
    async request(r) {
      const res = await fetchImpl(base + r.path, {
        method: r.method,
        headers: r.headers ?? {},
        body: r.body ?? null,
        redirect: 'error',
      });
      const headers: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        headers[k.toLowerCase()] = v;
      });
      return { status: res.status, headers, body: await res.text() };
    },
  } as HttpTransport;
}

const Certs = z.array(z.object({ certificate: z.string(), usage: z.array(z.string()) }));

/** Pobiera certyfikat MF o danym przeznaczeniu (GET /security/public-key-certificates, bez auth). */
export async function fetchMfCertificate(
  transport: HttpTransport,
  usage: 'KsefTokenEncryption' | 'SymmetricKeyEncryption',
): Promise<X509Certificate> {
  const res = await transport.request({ method: 'GET', path: '/security/public-key-certificates' });
  if (res.status !== 200) throw new Error(`klucze publiczne KSeF: HTTP ${res.status}`);
  const parsed = Certs.safeParse(JSON.parse(res.body));
  if (!parsed.success) throw new Error('klucze publiczne KSeF: zly format');
  const c = parsed.data.find((x) => x.usage.includes(usage));
  if (!c) throw new Error(`brak certyfikatu KSeF: ${usage}`);
  return new X509Certificate(Buffer.from(c.certificate, 'base64'));
}

export async function createTokenEncryptor(transport: HttpTransport): Promise<TokenEncryptor> {
  const key = (await fetchMfCertificate(transport, 'KsefTokenEncryption')).publicKey;
  return (token, ts) =>
    publicEncrypt(
      { key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(`${token}|${ts}`, 'utf8'),
    ).toString('base64');
}

export interface EncryptedInvoice {
  invoiceHash: string;
  invoiceSize: number;
  encryptedInvoiceHash: string;
  encryptedInvoiceSize: number;
  encryptedInvoiceContent: string;
}

export interface SessionCrypto {
  encryption: { encryptedSymmetricKey: string; initializationVector: string };
  encryptInvoice(xml: string): EncryptedInvoice;
}

const sha256b64 = (b: Buffer): string => createHash('sha256').update(b).digest('base64');

/** AES-256-CBC (PKCS#7); klucz sesji szyfrowany RSA-OAEP SHA-256 certyfikatem MF. */
export function createSessionCrypto(cert: X509Certificate): SessionCrypto {
  const key = randomBytes(32);
  const iv = randomBytes(16);
  const encryptedKey = publicEncrypt({ key: cert.publicKey, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, key);
  return {
    encryption: { encryptedSymmetricKey: encryptedKey.toString('base64'), initializationVector: iv.toString('base64') },
    encryptInvoice(xml) {
      const plain = Buffer.from(xml, 'utf8');
      const c = createCipheriv('aes-256-cbc', key, iv);
      const enc = Buffer.concat([c.update(plain), c.final()]);
      return {
        invoiceHash: sha256b64(plain),
        invoiceSize: plain.length,
        encryptedInvoiceHash: sha256b64(enc),
        encryptedInvoiceSize: enc.length,
        encryptedInvoiceContent: enc.toString('base64'),
      };
    },
  };
}
