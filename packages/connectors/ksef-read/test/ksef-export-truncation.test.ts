import { generateKeyPairSync } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { KsefApiError, KsefExportRunner, SlidingWindowLimiter, formatIsoUtc, planExports } from '../src/index.js';

const { publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
const BASE = Date.parse('2026-01-01T00:00:00Z');
const REF = '12345678-1234-1234-1234-1234567890ab';

/** Atrapa API: kazdy status 200 to pusta, ucieta paczka z kolejna data kontynuacji z `nextOf(from)`. */
function stub(nextOf: (from: string, n: number) => string) {
  let n = 0;
  let from = '';
  const api = {
    async request(req: { method: string; path: string; body?: string }) {
      if (req.method === 'POST') {
        from = JSON.parse(req.body!).filters.dateRange.from as string;
        return { status: 201, headers: {}, body: JSON.stringify({ referenceNumber: REF }) };
      }
      const body = { status: { code: 200 }, package: { invoiceCount: 0, size: 0, isTruncated: true, parts: [], lastPermanentStorageDate: nextOf(from, ++n) } };
      return { status: 200, headers: {}, body: JSON.stringify(body) };
    },
  };
  let t = 0;
  const sleep = async (ms: number): Promise<void> => void (t += ms);
  const limiter = new SlidingWindowLimiter({ nowMs: () => t, sleep });
  const runner = new KsefExportRunner({ api, limiter, mfPublic: publicKey, download: async () => Buffer.alloc(0), sleep, pollIntervalMs: 1 });
  return { runner, count: () => n };
}

const plan = () => planExports({ from: formatIsoUtc(BASE), to: formatIsoUtc(BASE + 10 * 86_400_000), subjectTypes: ['Subject2'] });

describe('kontynuacja uciętego eksportu: ochrona przed pętlą', () => {
  it('ta sama chwila w innym zapisie (bez milisekund) to brak postepu, nie petla', async () => {
    const { runner, count } = stub(() => '2026-01-01T00:00:00Z');
    await expect(runner.run(plan())).rejects.toBeInstanceOf(KsefApiError);
    expect(count()).toBe(1);
  });
  it('data wsteczna to brak postepu', async () => {
    const { runner } = stub((from) => formatIsoUtc(Date.parse(from) - 1000));
    await expect(runner.run(plan())).rejects.toThrow(/bez postepu/);
  });
  it('niepoprawna data kontynuacji konczy sie bledem', async () => {
    const { runner } = stub(() => 'nie-data');
    await expect(runner.run(plan())).rejects.toBeInstanceOf(KsefApiError);
  });
  it('kontynuacja od konca zadania uznaje zadanie za kompletne', async () => {
    const { runner, count } = stub((_f, n) => formatIsoUtc(BASE + 10 * 86_400_000 + n));
    const res = await runner.run(plan());
    expect(count()).toBe(1);
    expect(res.exports).toBe(1);
  });
  it('twardy limit kontynuacji', async () => {
    let t = 0;
    const sleep = async (ms: number): Promise<void> => void (t += ms);
    let from = '';
    const api = {
      async request(req: { method: string; body?: string }) {
        if (req.method === 'POST') {
          from = JSON.parse(req.body!).filters.dateRange.from as string;
          return { status: 201, headers: {}, body: JSON.stringify({ referenceNumber: REF }) };
        }
        const next = formatIsoUtc(Date.parse(from) + 1);
        return { status: 200, headers: {}, body: JSON.stringify({ status: { code: 200 }, package: { invoiceCount: 0, size: 0, isTruncated: true, parts: [], lastPermanentStorageDate: next } }) };
      },
    };
    const runner = new KsefExportRunner({ api, limiter: new SlidingWindowLimiter({ nowMs: () => t, sleep }), mfPublic: publicKey, download: async () => Buffer.alloc(0), sleep, pollIntervalMs: 1, maxContinuations: 3 });
    await expect(runner.run(plan())).rejects.toThrow(/limit kontynuacji/);
  });
});
