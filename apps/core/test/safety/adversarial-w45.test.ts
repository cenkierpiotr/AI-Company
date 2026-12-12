import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { detectCredentials } from '../../src/safety/credential-detect.js';
import { assertAllowedUrl, assertResolvedAddress, signWebhook, ssrfPolicyFromEnv, verifyWebhook } from '../../src/channels/telephony/security.js';

// Fala 45 pkt 5: przypadki przeciwnika dla detektora poswiadczen (ReDoS), omijania SSRF i powtorzen webhooka.
const strict = ssrfPolicyFromEnv({ NODE_ENV: 'production' });

function timed(fn: () => unknown): number {
  const t = performance.now();
  fn();
  return performance.now() - t;
}

describe('credential-detect: odpornosc na ReDoS', () => {
  const N = 200_000;
  const cases: Record<string, () => { body?: string; url?: string; headers?: Record<string, string> }> = {
    'powtorzone password bez cudzyslowu': () => ({ body: 'password'.repeat(N / 8) }),
    'tysiace otwartych kluczy JSON': () => ({ body: '"a'.repeat(N / 2) }),
    'klucz JSON bez wartosci': () => ({ body: `"${'k'.repeat(N)}"` }),
    'JWT bez kropek': () => ({ body: 'eyJ'.repeat(N / 3) }),
    'JWT z mylacymi myslnikami': () => ({ body: '-eyJ'.repeat(N / 4) + '.' }),
    'JWT z tysiacem kropek': () => ({ body: 'eyJhbGciOiJIUzI1NiJ9.'.repeat(N / 20) }),
    'PEM z dlugim prefiksem': () => ({ body: '-----BEGIN ' + 'A '.repeat(N / 2) + 'KEY-----' }),
    'bearer z dlugim ciagiem': () => ({ body: 'bearer ' + 'a'.repeat(N) + '!' }),
    'parametry bez wartosci': () => ({ body: '&token='.repeat(N / 7) }),
    'URL z userinfo bez @': () => ({ url: 'http://' + 'a:'.repeat(N / 2) }),
    'naglowek z dlugimi segmentami': () => ({ headers: { 'x-custom': 'eyJ' + 'a.'.repeat(N / 2) } }),
    'AWS prefiks powtorzony': () => ({ body: 'AKIA'.repeat(N / 4) }),
  };
  for (const [name, mk] of Object.entries(cases)) {
    it(`${name}: wynik w < 1000 ms`, () => {
      const req = mk();
      expect(timed(() => detectCredentials(req))).toBeLessThan(1000);
    });
  }

  it('wykrywa poswiadczenia ukryte po dlugim wypelniaczu', () => {
    const filler = 'x'.repeat(50_000);
    expect(detectCredentials({ body: `${filler}&password=hunter2` })).toContain('api_key_param');
    expect(detectCredentials({ body: `${filler} {"db_password": "x"}` })).toContain('json_secret');
  });
});

describe('SSRF: obejscia zapisu adresu (WHATWG normalizuje do IPv4 przed sprawdzeniem)', () => {
  const bypass = [
    'http://0x7f.1/', 'http://2130706433/', 'http://017700000001/', 'http://127.1/', 'http://0.0.0.0/',
    'http://[::1]/', 'http://[0:0:0:0:0:0:0:1]/', 'http://[::ffff:127.0.0.1]/', 'http://[::ffff:7f00:1]/',
    'http://localhost./', 'http://LOCALHOST/', 'http://169.254.169.254/', 'http://[::ffff:169.254.169.254]/', 'http://2852039166/',
    'http://[fd00::1]/', 'http://10.0.0.1/', 'http://0xa.0.0.1/', 'http://192.168.1.1/', 'http://172.16.0.1/',
  ];
  for (const raw of bypass) {
    it(`blokuje ${raw}`, () => {
      const host = new URL(raw).hostname;
      expect(() => assertAllowedUrl(raw, new Set([host]), { policy: strict })).toThrow(/ssrf_blocked/);
    });
  }
  it('userinfo w URL jest odrzucone (host@zly)', () => {
    expect(() => assertAllowedUrl('https://ok.example.com@127.0.0.1/', new Set(['ok.example.com', '127.0.0.1']), { policy: strict })).toThrow(/userinfo/);
    expect(() => assertAllowedUrl('https://ok.example.com:pass@evil.example.net/', new Set(['evil.example.net']), { policy: strict })).toThrow(/userinfo/);
  });
  it('host spoza allowlisty i obce schematy odrzucone', () => {
    expect(() => assertAllowedUrl('https://ok.example.com.evil.net/', new Set(['ok.example.com']), { policy: strict })).toThrow(/host_not_allowed/);
    expect(() => assertAllowedUrl('https://evil.net/#@ok.example.com', new Set(['ok.example.com']), { policy: strict })).toThrow(/host_not_allowed/);
    for (const u of ['file:///etc/passwd', 'gopher://ok.example.com/', 'ftp://ok.example.com/', 'javascript:alert(1)']) {
      expect(() => assertAllowedUrl(u, new Set(['ok.example.com']), { policy: strict })).toThrow(/ssrf_blocked/);
    }
  });
  it('adresy po rozwiazaniu DNS: zapisy IPv6 prowadzace do loopback/metadanych/prywatnych sa blokowane', () => {
    for (const a of ['::1', '0:0:0:0:0:0:0:1', '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a00:1', '::ffff:169.254.169.254', '::ffff:a9fe:a9fe', '169.254.169.254', '127.0.0.1', '10.1.2.3', 'fd12::1', '100.100.100.200', '100.64.0.1', '0.0.0.0']) {
      expect(() => assertResolvedAddress(a, strict), a).toThrow(/ssrf_blocked/);
    }
    for (const a of ['nie-ip', '', '999.1.1.1', '1.2.3']) expect(() => assertResolvedAddress(a, strict), a).toThrow(/ssrf_blocked/);
    expect(() => assertResolvedAddress('93.184.216.34', strict)).not.toThrow();
    expect(() => assertResolvedAddress('2606:2800:220:1:248:1893:25c8:1946', strict)).not.toThrow();
  });
});

describe('webhook HMAC: powtorzenia i manipulacje', () => {
  const secret = 'syntetyczny-sekret-testowy';
  const body = '{"event":"CHANNEL_ANSWER","id":"e1"}';
  const mk = (t0: number) => new FakeClock(new Date(t0));
  const T = Date.parse('2026-12-02T10:00:00Z');
  const ts = String(Math.floor(T / 1000));
  const sig = signWebhook(secret, ts, body);
  const base = { secret, rawBody: body, signatureHeader: sig, timestampHeader: ts };

  it('swieza poprawna sygnatura przechodzi, prefiks sha256= tez', () => {
    expect(verifyWebhook({ ...base, clock: mk(T) }).ok).toBe(true);
    expect(verifyWebhook({ ...base, signatureHeader: `sha256=${sig}`, clock: mk(T + 1000) }).ok).toBe(true);
  });
  it('replay po oknie tolerancji (przeszlosc i przyszlosc) jest odrzucony', () => {
    expect(verifyWebhook({ ...base, clock: mk(T + 301_000) })).toEqual({ ok: false, reasonCode: 'timestamp_stale' });
    expect(verifyWebhook({ ...base, clock: mk(T - 301_000) })).toEqual({ ok: false, reasonCode: 'timestamp_stale' });
    expect(verifyWebhook({ ...base, clock: mk(T + 20_000), toleranceSec: 10 }).ok).toBe(false);
  });
  it('zmiana tresci, znacznika czasu, sekretu lub sygnatury jest odrzucona', () => {
    const c = mk(T);
    expect(verifyWebhook({ ...base, rawBody: body + ' ', clock: c })).toEqual({ ok: false, reasonCode: 'signature_invalid' });
    expect(verifyWebhook({ ...base, timestampHeader: String(Number(ts) + 1), clock: c })).toEqual({ ok: false, reasonCode: 'signature_invalid' });
    expect(verifyWebhook({ ...base, secret: 'inny', clock: c }).ok).toBe(false);
    expect(verifyWebhook({ ...base, secret: '', clock: c })).toEqual({ ok: false, reasonCode: 'signature_invalid' });
    expect(verifyWebhook({ ...base, signatureHeader: sig.slice(0, 62) + '00', clock: c }).ok).toBe(false);
    expect(verifyWebhook({ ...base, signatureHeader: 'zz'.repeat(32), clock: c }).ok).toBe(false);
    expect(verifyWebhook({ ...base, signatureHeader: undefined, clock: c })).toEqual({ ok: false, reasonCode: 'signature_missing' });
  });
  it('niepoprawne znaczniki czasu (ujemny, notacja naukowa, hex, za dlugi, pusty)', () => {
    const c = mk(T);
    for (const t of ['-1', '1e9', '0x10', '1'.repeat(13), '', ' 1', 'NaN']) {
      expect(verifyWebhook({ ...base, timestampHeader: t, clock: c }), t).toEqual({ ok: false, reasonCode: 'timestamp_invalid' });
    }
  });
});
