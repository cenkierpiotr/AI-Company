import { describe, expect, it } from 'vitest';
import { buildApp, parseTrustProxy } from '../src/app.js';

const checks = { postgres: async () => {}, nats: async () => {} };

function appWith(trustProxy?: Parameters<typeof buildApp>[0]['trustProxy']) {
  return buildApp({
    checks,
    ...(trustProxy !== undefined ? { trustProxy } : {}),
    register: (a) => {
      a.get('/ip', async (req) => ({ ip: req.ip }));
    },
  });
}

describe('F-34: trustProxy i adres klienta', () => {
  it('domyslnie ignoruje X-Forwarded-For (nie da sie podszyc pod inny adres)', async () => {
    const r = await appWith().inject({ method: 'GET', url: '/ip', remoteAddress: '10.0.0.5', headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(r.json()).toEqual({ ip: '10.0.0.5' });
  });

  it('dla zaufanego proxy uzywa adresu klienta z naglowka', async () => {
    const r = await appWith(['10.0.0.5']).inject({ method: 'GET', url: '/ip', remoteAddress: '10.0.0.5', headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(r.json()).toEqual({ ip: '1.2.3.4' });
  });

  it('zaufanie tylko do wskazanego proxy (CIDR): obcy nadawca nie moze podszywac sie', async () => {
    const app = appWith(['10.0.0.0/8']);
    const trusted = await app.inject({ method: 'GET', url: '/ip', remoteAddress: '10.0.0.5', headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(trusted.json()).toEqual({ ip: '1.2.3.4' });
    const other = await app.inject({ method: 'GET', url: '/ip', remoteAddress: '203.0.113.9', headers: { 'x-forwarded-for': '1.2.3.4' } });
    expect(other.json()).toEqual({ ip: '203.0.113.9' });
  });

  it('parseTrustProxy: domyslnie false, liczba, true, lista', () => {
    expect(parseTrustProxy(undefined)).toBe(false);
    expect(parseTrustProxy('')).toBe(false);
    expect(parseTrustProxy('0')).toBe(false);
    expect(() => parseTrustProxy('2')).toThrow();
    expect(parseTrustProxy('true')).toBe(true);
    expect(parseTrustProxy('10.0.0.0/8, 172.16.0.0/12')).toEqual(['10.0.0.0/8', '172.16.0.0/12']);
  });
});
