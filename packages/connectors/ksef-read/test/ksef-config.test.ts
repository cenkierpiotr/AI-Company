import { createPrivateKey, privateDecrypt, constants, createDecipheriv, X509Certificate } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import {
  KSEF_BASE_URLS,
  KsefApiSource,
  createFetchTransport,
  createSessionCrypto,
  createTokenEncryptor,
  loadKsefConfig,
} from '../src/index.js';

const okEnv = { KSEF_ENV: 'prod', KSEF_CONTEXT_NIP: '5260001246', KSEF_TOKEN: 'tajny-token-123' };

describe('loadKsefConfig', () => {
  it('wybiera srodowisko z env (test/demo/prod)', () => {
    for (const e of ['test', 'demo', 'prod'] as const) {
      expect(loadKsefConfig({ ...okEnv, KSEF_ENV: e }).baseUrl).toBe(KSEF_BASE_URLS[e]);
    }
    expect(KSEF_BASE_URLS.prod).toBe('https://api.ksef.mf.gov.pl/v2');
  });
  it('odrzuca brak/zle env, brak sekretow, http i obce hosty', () => {
    expect(() => loadKsefConfig({ ...okEnv, KSEF_ENV: undefined })).toThrow(/KSEF_ENV/);
    expect(() => loadKsefConfig({ ...okEnv, KSEF_ENV: 'staging' })).toThrow(/KSEF_ENV/);
    expect(() => loadKsefConfig({ ...okEnv, KSEF_TOKEN: undefined })).toThrow(/KSEF_TOKEN/);
    expect(() => loadKsefConfig({ ...okEnv, KSEF_CONTEXT_NIP: '12' })).toThrow(/NIP/);
    expect(() => loadKsefConfig({ ...okEnv, KSEF_BASE_URL: 'http://api.ksef.mf.gov.pl/v2' })).toThrow(/https/);
    expect(() => loadKsefConfig({ ...okEnv, KSEF_BASE_URL: 'https://api.ksef.mf.gov.pl.evil.com/v2' })).toThrow(/domena/);
  });
});

function selfSignedCert(): { cert: X509Certificate; priv: string } {
  const dir = mkdtempSync(join(tmpdir(), 'ksef-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-subj', '/CN=t', '-days', '1'], { stdio: 'ignore' });
  return { cert: new X509Certificate(readFileSync(join(dir, 'c.pem'))), priv: readFileSync(join(dir, 'k.pem'), 'utf8') };
}

describe('transport i kryptografia (fetch mock)', () => {
  it('transport wola fetch na bazie https i nie podaza za przekierowaniami', async () => {
    const f = vi.fn(async () => new Response('{"a":1}', { status: 200, headers: { 'Retry-After': '5' } }));
    const t = createFetchTransport(KSEF_BASE_URLS.test, f as unknown as typeof fetch);
    const r = await t.request({ method: 'GET', path: '/x' });
    expect(f).toHaveBeenCalledWith('https://api-test.ksef.mf.gov.pl/v2/x', expect.objectContaining({ redirect: 'error' }));
    expect(r.headers['retry-after']).toBe('5');
    expect(() => createFetchTransport('http://api-test.ksef.mf.gov.pl/v2')).toThrow();
  });

  it('szyfruje token i fakture, sesja + wysylka + status na mocku', async () => {
    const { cert, priv } = selfSignedCert();
    const certB64 = cert.raw.toString('base64');
    const calls: string[] = [];
    let sent: Record<string, string> = {};
    let sessBody: { encryption: { encryptedSymmetricKey: string; initializationVector: string } } | null = null;
    const f = vi.fn(async (url: string, init: RequestInit) => {
      const path = url.replace(KSEF_BASE_URLS.test, '');
      calls.push(`${init.method} ${path}`);
      const j = (o: unknown, s = 200): Response => new Response(JSON.stringify(o), { status: s });
      if (path === '/security/public-key-certificates') {
        return j([{ certificate: certB64, usage: ['KsefTokenEncryption', 'SymmetricKeyEncryption'] }]);
      }
      if (path === '/auth/challenge') return j({ challenge: 'ch', timestampMs: 1000 });
      if (path === '/auth/ksef-token') return j({ referenceNumber: '00000000-0000-4000-8000-0000000000a1', authenticationToken: { token: 'a' } });
      if (path === '/auth/00000000-0000-4000-8000-0000000000a1') return j({ status: { code: 200 } });
      if (path === '/auth/token/redeem') {
        return j({ accessToken: { token: 'acc', validUntil: '2030-01-01T00:00:00Z' }, refreshToken: { token: 'r', validUntil: '2030-01-01T00:00:00Z' } });
      }
      if (path === '/sessions/online') {
        sessBody = JSON.parse(init.body as string);
        return j({ referenceNumber: '00000000-0000-4000-8000-0000000000b1' });
      }
      if (path === '/sessions/online/00000000-0000-4000-8000-0000000000b1/invoices') {
        sent = JSON.parse(init.body as string);
        return j({ referenceNumber: '00000000-0000-4000-8000-0000000000d1' });
      }
      if (path === '/sessions/online/00000000-0000-4000-8000-0000000000b1/close') return new Response(null, { status: 204 });
      if (path === '/sessions/00000000-0000-4000-8000-0000000000b1/invoices/00000000-0000-4000-8000-0000000000d1') return j({ status: { code: 200 }, ksefNumber: '5260001246-20261202-AAAAAA-BBBBBB-CC' });
      return j({}, 404);
    });
    const transport = createFetchTransport(KSEF_BASE_URLS.test, f as unknown as typeof fetch);
    const encrypt = await createTokenEncryptor(transport);
    const enc = encrypt('tok', 1000);
    const dec = privateDecrypt({ key: createPrivateKey(priv), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(enc, 'base64'));
    expect(dec.toString()).toBe('tok|1000');

    const src = new KsefApiSource({ transport, contextNip: '5260001246', ksefToken: 'tok', encrypt, now: () => new Date('2026-12-02T10:00:00Z') });
    const sc = createSessionCrypto(cert);
    const sess = await src.openSession(sc);
    const inv = await src.sendInvoice(sess, sc, '<Faktura>zl</Faktura>');
    await src.closeSession(sess);
    const st = await src.invoiceStatus(sess, inv);
    expect(st).toEqual({ code: 200, ksefNumber: '5260001246-20261202-AAAAAA-BBBBBB-CC' });
    expect(calls.every((c) => !c.includes('http:'))).toBe(true);

    const key = privateDecrypt({ key: createPrivateKey(priv), padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' }, Buffer.from(sessBody!.encryption.encryptedSymmetricKey, 'base64'));
    const d = createDecipheriv('aes-256-cbc', key, Buffer.from(sessBody!.encryption.initializationVector, 'base64'));
    const plain = Buffer.concat([d.update(Buffer.from(sent['encryptedInvoiceContent']!, 'base64')), d.final()]).toString();
    expect(plain).toBe('<Faktura>zl</Faktura>');
    expect(sent['invoiceSize']).toBe(21);
  });
});
