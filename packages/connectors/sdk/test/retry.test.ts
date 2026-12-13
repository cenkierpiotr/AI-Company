import { describe, expect, it, vi } from 'vitest';
import { createError } from '@acos/contracts';
import { ConnectorApiError, TransportError, mapHttpError, withRetry } from '../src/index.js';

const apiErr = (status: number, headers: Record<string, string> = {}) =>
  new ConnectorApiError(mapHttpError('svc', status, headers, 'c1', 'op'));

describe('withRetry', () => {
  it('powtarza przy 5xx i konczy sukcesem', async () => {
    const fn = vi.fn().mockRejectedValueOnce(apiErr(503)).mockResolvedValueOnce('ok');
    const sleep = vi.fn(async () => {});
    await expect(withRetry(fn, { maxAttempts: 3, baseMs: 10, idempotent: true, sleep })).resolves.toBe('ok');
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it('szanuje Retry-After przy 429', async () => {
    const fn = vi.fn().mockRejectedValueOnce(apiErr(429, { 'retry-after': '7' })).mockResolvedValueOnce(1);
    const sleep = vi.fn(async () => {});
    await withRetry(fn, { maxAttempts: 2, baseMs: 10, idempotent: true, sleep });
    expect(sleep).toHaveBeenCalledWith(7000);
  });

  it('bez flagi idempotent nie powtarza (brak duplikatu zapisu)', async () => {
    const fn = vi.fn().mockRejectedValue(apiErr(503));
    await expect(withRetry(fn, { maxAttempts: 5, baseMs: 1 })).rejects.toBeInstanceOf(ConnectorApiError);
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('nie powtarza 4xx', async () => {
    const fn = vi.fn().mockRejectedValue(apiErr(400));
    await expect(withRetry(fn, { maxAttempts: 5, baseMs: 1, idempotent: true, sleep: async () => {} })).rejects.toBeDefined();
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it('powtarza timeout z wykladniczym opoznieniem i respektuje maxAttempts', async () => {
    const fn = vi.fn().mockRejectedValue(new TransportError('timeout', 't'));
    const sleep = vi.fn(async () => {});
    await expect(withRetry(fn, { maxAttempts: 3, baseMs: 100, idempotent: true, sleep })).rejects.toBeInstanceOf(TransportError);
    expect(fn).toHaveBeenCalledTimes(3);
    expect(sleep.mock.calls.map((c) => (c as unknown as [number])[0])).toEqual([100, 200]);
  });

  it('createError jest dostepny (sanity)', () => {
    expect(createError).toBeTypeOf('function');
  });
});
