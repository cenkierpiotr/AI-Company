import { describe, expect, it, vi } from 'vitest';
import { FetchHttpTransport, TransportError } from '../src/index.js';

function res(status: number, body = '', headers: Record<string, string> = {}): Response {
  return new Response(body, { status, headers });
}

describe('FetchHttpTransport', () => {
  it('wysyla zadanie z domyslnymi naglowkami i zwraca status, naglowki, tresc', async () => {
    const f = vi.fn(async () => res(200, '{"ok":1}', { 'X-Test': 'a' }));
    const t = new FetchHttpTransport('https://api.example.com/v1', { fetchImpl: f as unknown as typeof fetch, defaultHeaders: { 'x-api-version': '2' } });
    const r = await t.request({ method: 'GET', path: '/items?a=1' });
    expect(r).toEqual({ status: 200, headers: { 'content-type': 'text/plain;charset=UTF-8', 'x-test': 'a' }, body: '{"ok":1}' });
    const [url, init] = f.mock.calls[0] as unknown as [URL, RequestInit];
    expect(url.toString()).toBe('https://api.example.com/v1/items?a=1');
    expect((init.headers as Record<string, string>)['x-api-version']).toBe('2');
  });

  it('timeout przerywa zadanie', async () => {
    const f = vi.fn((_u: unknown, init: RequestInit) => new Promise<Response>((_ok, fail) => {
      init.signal?.addEventListener('abort', () => fail(new Error('aborted')));
    }));
    const t = new FetchHttpTransport('https://api.example.com', { timeoutMs: 20, fetchImpl: f as unknown as typeof fetch });
    await expect(t.request({ method: 'GET', path: '/x' })).rejects.toMatchObject({ kind: 'timeout' });
  });

  it('przekierowanie w obrebie hosta jest sledzone', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(res(302, '', { location: '/b' }))
      .mockResolvedValueOnce(res(200, 'done'));
    const t = new FetchHttpTransport('https://api.example.com', { fetchImpl: f as unknown as typeof fetch });
    const r = await t.request({ method: 'GET', path: '/a' });
    expect(r.body).toBe('done');
    expect((f.mock.calls[1] as unknown as [URL])[0].toString()).toBe('https://api.example.com/b');
  });

  it('przekierowanie poza host bazowy jest zabronione (brak wycieku authorization)', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(302, '', { location: 'https://evil.example.org/x' }));
    const t = new FetchHttpTransport('https://api.example.com', { fetchImpl: f as unknown as typeof fetch });
    await expect(t.request({ method: 'GET', path: '/a', headers: { authorization: 'Bearer SECRET' } })).rejects.toBeInstanceOf(TransportError);
    expect(f).toHaveBeenCalledTimes(1);
  });

  it('sciezka zaczynajaca sie od // nie zmienia hosta (zawsze host bazowy)', async () => {
    const f = vi.fn().mockResolvedValueOnce(res(200, 'ok'));
    const t = new FetchHttpTransport('https://api.example.com', { fetchImpl: f as unknown as typeof fetch });
    await t.request({ method: 'GET', path: '//evil.example.org/x' });
    expect(new URL(String(f.mock.calls[0]?.[0])).host).toBe('api.example.com');
  });

  it('nie loguje naglowka authorization ani w bledzie', async () => {
    const spy = vi.spyOn(console, 'log');
    const f = vi.fn().mockRejectedValue(new Error('boom Bearer SECRET'));
    const t = new FetchHttpTransport('https://api.example.com', { fetchImpl: f as unknown as typeof fetch });
    const err = await t.request({ method: 'GET', path: '/a', headers: { authorization: 'Bearer SECRET' } }).catch((e: Error) => e);
    expect((err as Error).message).not.toContain('SECRET');
    expect(spy).not.toHaveBeenCalled();
  });
});
