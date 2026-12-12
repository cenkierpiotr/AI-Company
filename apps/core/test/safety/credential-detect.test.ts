import { describe, expect, it } from 'vitest';
import { carriesCredentials, detectCredentials } from '../../src/safety/credential-detect.js';

describe('detectCredentials', () => {
  it('wykrywa Basic, Bearer i nietypowe schematy w Authorization', () => {
    expect(detectCredentials({ headers: { Authorization: 'Basic dXNlcjpwYXNz' } })).toEqual(['basic_auth']);
    expect(detectCredentials({ headers: { authorization: 'Bearer abc.def.ghi' } })).toEqual(['bearer']);
    expect(detectCredentials({ headers: { Authorization: 'Token abcdef' } })).toEqual(['api_key_header']);
  });
  it('wykrywa naglowki kluczy API', () => {
    expect(detectCredentials({ headers: { 'X-API-Key': 'k123' } })).toContain('api_key_header');
    expect(detectCredentials({ headers: { 'x-api-key': '  ' } })).toEqual([]);
  });
  it('wykrywa JWT i klucz AWS w naglowku, URL i body', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abcd1234';
    expect(detectCredentials({ headers: { cookie: `s=${jwt}` } })).toContain('jwt');
    expect(detectCredentials({ body: `{"x":"${jwt}"}` })).toContain('jwt');
    expect(detectCredentials({ body: 'id=AKIAIOSFODNN7EXAMPLE' })).toContain('aws_access_key');
    expect(detectCredentials({ url: 'https://h.example/p/AKIAIOSFODNN7EXAMPLE' })).toContain('aws_access_key');
  });
  it('wykrywa PEM klucza prywatnego (nie certyfikat)', () => {
    const hdr = (kind: string): string => '-----' + 'BEGIN ' + kind + '-----';
    expect(detectCredentials({ body: `${hdr('RSA PRIVATE KEY')}\nMIIE` })).toContain('pem_private_key');
    expect(detectCredentials({ body: hdr('PRIVATE KEY') })).toContain('pem_private_key');
    expect(detectCredentials({ body: hdr('CERTIFICATE') })).toEqual([]);
  });
  it('wykrywa userinfo w URL i parametry sekretow w zapytaniu', () => {
    expect(detectCredentials({ url: 'https://u:p@h.example/x' })).toContain('url_userinfo');
    expect(detectCredentials({ url: 'https://h.example/x?token=abc' })).toContain('api_key_param');
    expect(detectCredentials({ url: 'https://h.example/x?a=1&client_secret=zz' })).toContain('api_key_param');
    expect(detectCredentials({ url: 'https://h.example/x?page=2' })).toEqual([]);
  });
  it('wykrywa sekrety w formularzu i JSON, zachowuje stare wzorce', () => {
    expect(detectCredentials({ body: 'user=a&password=b' })).toContain('api_key_param');
    expect(detectCredentials({ body: 'api_key=zzz' })).toContain('api_key_param');
    expect(detectCredentials({ body: '{"db_password":"hunter2"}' })).toContain('json_secret');
    expect(detectCredentials({ body: '{"clientSecret": "s3"}' })).toContain('json_secret');
    expect(detectCredentials({ body: '{"password":""}' })).toEqual([]);
  });
  it('brak fałszywych trafien na zwyklym zadaniu; wynik nie zawiera wartosci', () => {
    const r = { url: 'https://api.example/v1/items?limit=10', headers: { accept: 'application/json' }, body: '{"name":"abc","qty":2}' };
    expect(carriesCredentials(r)).toBe(false);
    expect(JSON.stringify(detectCredentials({ headers: { authorization: 'Bearer SUPERSECRETVALUE' } }))).not.toContain('SUPERSECRET');
  });
});

describe('W42 S-01: ReDoS i cookie', () => {
  const t = (f: () => unknown): number => {
    const a = Date.now();
    f();
    return Date.now() - a;
  };
  it('JSON z powtorzonym slowem kluczowym bez cudzyslowu dziala liniowo', () => {
    const body = '"' + 'password'.repeat(50_000) + '"x';
    expect(t(() => detectCredentials({ body }))).toBeLessThan(1000);
  });
  it('lancuch eyJ-eyJ- bez kropki dziala liniowo', () => {
    const body = 'eyJabcdefgh' + '-eyJabcdefgh'.repeat(40_000);
    expect(t(() => detectCredentials({ body }))).toBeLessThan(1000);
  });
  it('powtorzone BEGIN bez konca nie zawiesza detekcji', () => {
    const body = '-----BEGIN '.repeat(20_000) + 'A '.repeat(20_000);
    expect(t(() => detectCredentials({ body }))).toBeLessThan(1000);
  });
  it('nadal wykrywa JWT, JSON z haslem i naglowek Cookie', () => {
    const jwt = ['eyJhbGciOiJIUzI1NiJ9', 'eyJzdWIiOiIxMjM0NSJ9', 'abcd1234'].join('.');
    expect(detectCredentials({ body: `token ${jwt} koniec` })).toContain('jwt');
    expect(detectCredentials({ headers: { 'X-Foo': `x ${jwt}` } })).toContain('jwt');
    expect(detectCredentials({ body: '{"a":1,"db_password": "x1"}' })).toContain('json_secret');
    expect(detectCredentials({ headers: { Cookie: 'sid=abc' } })).toContain('api_key_header');
  });
});
