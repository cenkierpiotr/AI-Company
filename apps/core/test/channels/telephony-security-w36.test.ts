import { describe, expect, it } from 'vitest';
import { assertAllowedUrl, assertCredentialTransport, createSafeHttpClient, extractDlrToken, parseHostAllowlist, signDlrToken, ssrfPolicyFromEnv } from '../../src/channels/telephony/security.js';

describe('M-02 telefonia: BLOCK_PRIVATE, https dla poswiadczen, token DLR, limit body', () => {
  it('ACOS_TELEPHONY_BLOCK_PRIVATE=1 blokuje RFC1918 i loopback mapowany nawet z ALLOW_PRIVATE i allowLoopback', () => {
    const policy = ssrfPolicyFromEnv({ ACOS_TELEPHONY_BLOCK_PRIVATE: '1', ACOS_TELEPHONY_ALLOW_PRIVATE: '1' });
    for (const h of ['10.0.0.1', '172.16.0.1', '192.168.0.1']) {
      expect(() => assertAllowedUrl(`https://${h}/`, parseHostAllowlist(h), { policy })).toThrow(/private_range/);
    }
    expect(() => assertAllowedUrl('http://[::ffff:127.0.0.1]/', parseHostAllowlist('[::ffff:7f00:1]'), { policy, allowLoopback: true })).toThrow(/loopback/);
    // domyslnie wylaczona: prywatne dozwolone poza produkcja
    expect(assertAllowedUrl('http://10.0.0.1/', parseHostAllowlist('10.0.0.1'), { policy: ssrfPolicyFromEnv({}) }).hostname).toBe('10.0.0.1');
  });

  it('Basic auth i haslo w body wymagaja https poza loopbackiem i hostami sandboxu', async () => {
    const fetchImpl = (async () => new Response('ok')) as typeof fetch;
    const allow = parseHostAllowlist('pbx.example.com,127.0.0.1,sbx-jasmin:1401');
    const client = createSafeHttpClient(allow, fetchImpl, ssrfPolicyFromEnv({ ACOS_TELEPHONY_PLAINTEXT_HOSTS: 'sbx-jasmin:1401' }), { unsafeSkipDnsPin: true });
    await expect(client({ method: 'POST', url: 'http://pbx.example.com/send', body: 'username=u&password=p' })).rejects.toThrow(/https_required_for_credentials/);
    await expect(client({ method: 'GET', url: 'http://pbx.example.com/x', headers: { Authorization: 'Basic eDp5' } })).rejects.toThrow(/https_required_for_credentials/);
    // loopback nie przechodzi przez klienta (SSRF), ale regula transportu go dopuszcza
    expect(() => assertCredentialTransport(new URL('http://127.0.0.1/s'), { body: 'password=p' }, ssrfPolicyFromEnv({}))).not.toThrow();
    expect(() => assertCredentialTransport(new URL('http://127.0.0.1/s'), { body: 'password=p' }, ssrfPolicyFromEnv({ ACOS_TELEPHONY_BLOCK_PRIVATE: '1' }))).toThrow(/https_required/);
    expect((await client({ method: 'POST', url: 'http://sbx-jasmin:1401/send', body: 'password=p' })).status).toBe(200);
    expect((await client({ method: 'POST', url: 'https://pbx.example.com/send', body: 'password=p' })).status).toBe(200);
    expect((await client({ method: 'GET', url: 'http://pbx.example.com/x' })).status).toBe(200);
  });

  it('body odpowiedzi czytane strumieniowo z limitem 64 kB', async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(c) {
        pulled++;
        c.enqueue(new Uint8Array(16 * 1024).fill(97));
        if (pulled > 1000) c.close();
      },
    });
    const client = createSafeHttpClient(parseHostAllowlist('pbx.example.com'), (async () => new Response(stream)) as typeof fetch, undefined, { unsafeSkipDnsPin: true });
    const res = await client({ method: 'GET', url: 'https://pbx.example.com/' });
    expect(res.body.length).toBe(64 * 1024);
    expect(pulled).toBeLessThan(10);
  });

  it('token DLR z naglowka ma pierwszenstwo, ?t= dziala dalej', () => {
    const tok = signDlrToken('s', 'c');
    expect(extractDlrToken({ t: 'q' }, { 'x-acos-dlr-token': tok })).toBe(tok);
    expect(extractDlrToken({ t: 'q' }, {})).toBe('q');
    expect(extractDlrToken({}, undefined)).toBeUndefined();
  });

  it('BLOCK_PRIVATE: warianty loopbacku (IPv4-compatible, NAT64, 6to4, localhost, fe80::/10, 0.x) sa blokowane', () => {
    const policy = ssrfPolicyFromEnv({ ACOS_TELEPHONY_BLOCK_PRIVATE: '1' });
    for (const h of ['[::7f00:1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::]', 'localhost', 'localhost.', 'a.localhost', '[febf::1]', '[::a9fe:a9fe]', '0.1.2.3', '2130706433', '0x7f.1', '0177.0.0.1']) {
      const u = new URL(`http://${h}/`).hostname;
      expect(() => assertAllowedUrl(`http://${h}/`, parseHostAllowlist(u), { policy }), h).toThrow(/loopback_or_metadata/);
    }
  });
});

describe('Q-01 credential-detect w transporcie telefonii', () => {
  const policy = { allowPrivate: false, requireHttpsExternal: true };
  const u = (s: string) => new URL(s);
  it.each([
    ['bearer', { headers: { Authorization: 'Bearer abcdefgh12345678' } }],
    ['x-api-key', { headers: { 'X-Api-Key': 'k1' } }],
    ['json password', { body: '{"db_password":"x"}' }],
    ['query token w URL', {}],
  ])('blokuje %s po http dla hosta zewnetrznego', (name, req) => {
    const url = name === 'query token w URL' ? u('http://sms.example.com/send?token=abc') : u('http://sms.example.com/send');
    expect(() => assertCredentialTransport(url, req, policy)).toThrow('ssrf_blocked:https_required_for_credentials');
  });
  it('przepuszcza zapytanie bez poswiadczen i https', () => {
    expect(() => assertCredentialTransport(u('http://sms.example.com/send'), { body: 'to=1&text=hi' }, policy)).not.toThrow();
    expect(() => assertCredentialTransport(u('https://sms.example.com/send'), { headers: { Authorization: 'Bearer abcdefgh12345678' } }, policy)).not.toThrow();
  });
});

describe('W41 R-01/R-03: CGNAT i readBodyLimited', () => {
  it('CGNAT 100.64/10 zablokowany domyslnie, dozwolony tylko przez ACOS_TELEPHONY_ALLOW_CIDRS', () => {
    const allow = parseHostAllowlist('100.100.1.2,100.120.1.2');
    expect(() => assertAllowedUrl('http://100.100.1.2/', allow, { policy: ssrfPolicyFromEnv({}) })).toThrow(/cgnat/);
    expect(() => assertAllowedUrl('http://100.100.1.2/', allow)).toThrow(/cgnat/);
    const policy = ssrfPolicyFromEnv({ ACOS_TELEPHONY_ALLOW_CIDRS: 'bzdura, 100.64.0.0/10' });
    expect(assertAllowedUrl('http://100.100.1.2/', allow, { policy }).hostname).toBe('100.100.1.2');
    const narrow = ssrfPolicyFromEnv({ ACOS_TELEPHONY_ALLOW_CIDRS: '100.100.1.0/24' });
    expect(assertAllowedUrl('http://100.100.1.2/', allow, { policy: narrow }).hostname).toBe('100.100.1.2');
    expect(() => assertAllowedUrl('http://100.120.1.2/', allow, { policy: narrow })).toThrow(/cgnat/);
    expect(() => assertAllowedUrl('http://100.63.0.1/', parseHostAllowlist('100.63.0.1'), { policy: ssrfPolicyFromEnv({}) })).not.toThrow();
  });

  it('readBodyLimited: brak body daje text(), ucieta wielobajtowa koncowka bez U+FFFD', async () => {
    const mk = (r: unknown) => createSafeHttpClient(parseHostAllowlist('pbx.example.com'), (async () => r) as unknown as typeof fetch, undefined, { unsafeSkipDnsPin: true });
    const noBody = { status: 200, body: null, text: async () => 'z mocka' };
    expect((await mk(noBody)({ method: 'GET', url: 'https://pbx.example.com/x' })).body).toBe('z mocka');
    const big = 'a'.repeat(64 * 1024 - 1) + 'ą';
    const res = await mk(new Response(big))({ method: 'GET', url: 'https://pbx.example.com/x' });
    expect(res.body).toBe('a'.repeat(64 * 1024 - 1));
    const res2 = await mk({ status: 200, body: null, text: async () => big })({ method: 'GET', url: 'https://pbx.example.com/x' });
    expect(res2.body).not.toContain('�');
  });
});
