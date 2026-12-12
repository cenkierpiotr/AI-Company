import { describe, expect, it } from 'vitest';
import { ErpAdapterError, erpGetJson, erpPostJson, type FetchLike } from '../src/index.js';

const ok = (body: unknown): FetchLike => async () => ({ ok: true, status: 200, json: async () => body }) as unknown as Awaited<ReturnType<FetchLike>>;

describe('erpGetJson / erpPostJson (wspolny helper L-04)', () => {
  it('zwraca JSON przy 200', async () => {
    expect(await erpGetJson(ok({ a: 1 }), new URL('https://x.example/a'), {})).toEqual({ a: 1 });
    expect(await erpPostJson(ok([2]), new URL('https://x.example/a'), {}, { q: 1 })).toEqual([2]);
  });
  it('POST wysyla metode, Content-Type i body', async () => {
    let seen: { method?: string; headers?: Record<string, string>; body?: string } = {};
    const f: FetchLike = async (_u, init) => {
      seen = init as typeof seen;
      return { ok: true, status: 200, json: async () => ({}) } as unknown as Awaited<ReturnType<FetchLike>>;
    };
    await erpPostJson(f, new URL('https://x.example/a'), { H: 'v' }, { q: 1 });
    expect(seen.method).toBe('POST');
    expect(seen.headers?.['Content-Type']).toBe('application/json');
    expect(seen.body).toBe('{"q":1}');
  });
  it('status != 2xx i blad sieci daja ErpAdapterError bez sekretow', async () => {
    const bad: FetchLike = async () => ({ ok: false, status: 503, json: async () => ({}) }) as unknown as Awaited<ReturnType<FetchLike>>;
    await expect(erpGetJson(bad, new URL('https://x.example/a'), { Authorization: 'Bearer SEKRET' })).rejects.toThrow(/503/);
    const boom: FetchLike = async () => { throw new Error('token SEKRET'); };
    const err = await erpGetJson(boom, new URL('https://x.example/a'), {}).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ErpAdapterError);
    expect((err as Error).message).not.toContain('SEKRET');
  });
});
