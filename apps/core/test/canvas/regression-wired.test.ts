import { describe, expect, it } from 'vitest';
import { PromptChangeGate, hashText } from '../../src/canvas/eval-feedback.js';
import {
  HttpRegressionModel,
  PgRegressionResultStore,
  createRegressionRunnerFromEnv,
} from '../../src/canvas/index.js';
import type { AuditPool } from '../../src/audit/pool.js';

const UUID = '22222222-2222-4222-8222-222222222222';
const okFetch = (text: string): typeof fetch =>
  (async () => new Response(JSON.stringify({ choices: [{ message: { content: text } }] }), { status: 200 })) as typeof fetch;

describe('podpiecie RegressionRunnera', () => {
  it('bez REGRESSION_LLM_URL runner nie powstaje', () => {
    expect(createRegressionRunnerFromEnv({}, { corrections: { list: () => [] }, results: { save: () => {}, latest: () => undefined } })).toBeUndefined();
  });

  it('z URL powstaje runner', () => {
    const r = createRegressionRunnerFromEnv({ REGRESSION_LLM_URL: 'https://x/v1/chat/completions' }, { corrections: { list: () => [] }, results: { save: () => {}, latest: () => undefined } });
    expect(r).toBeDefined();
  });

  it('HttpRegressionModel zwraca tekst i rzuca na HTTP != 200 oraz brak tekstu', async () => {
    const change = new PromptChangeGate().propose({ promptId: 'p1', newHash: 'h', proposedBy: 'a' });
    const c = { id: 'c1', entity: `procedure:${UUID}:step:1`, input: 'in', expectedHash: hashText('x') };
    expect(await new HttpRegressionModel({ url: 'http://x', allowInsecureHttp: true, model: 'm', fetchFn: okFetch('x') }).generate({ change, case: c })).toBe('x');
    const bad = (async () => new Response('{}', { status: 500 })) as typeof fetch;
    await expect(new HttpRegressionModel({ url: 'http://x', allowInsecureHttp: true, model: 'm', fetchFn: bad }).generate({ change, case: c })).rejects.toThrow(/HTTP 500/);
    const empty = (async () => new Response('{}', { status: 200 })) as typeof fetch;
    await expect(new HttpRegressionModel({ url: 'http://x', allowInsecureHttp: true, model: 'm', fetchFn: empty }).generate({ change, case: c })).rejects.toThrow(/brak textu/);
  });

  it('PgRegressionResultStore zapisuje wiersz na przypadek i odtwarza ostatni przebieg', async () => {
    const calls: { text: string; params: unknown[] }[] = [];
    const pool = {
      query: async (text: string, params: unknown[] = []) => {
        calls.push({ text, params });
        if (text.startsWith('SELECT')) {
          return { rows: [{ entity: 'e1', actual_hash: null, passed: true, model: 'm' }, { entity: 'e2', actual_hash: null, passed: false, model: 'm' }] };
        }
        return { rows: [] };
      },
      connect: async () => { throw new Error('nie uzywane'); },
    } as unknown as AuditPool;
    const store = new PgRegressionResultStore(pool);
    await store.save({
      changeId: 'ch', passed: false, total: 2, passedCount: 1, failedCount: 1, passRate: 0.5, threshold: 1, failedCaseIds: ['e2'], model: 'm',
      caseOutcomes: [
        { caseId: 'c1', entity: 'e1', expectedHash: 'a', actualHash: 'a', passed: true },
        { caseId: 'c2', entity: 'e2', expectedHash: 'a', actualHash: null, passed: false },
      ],
    });
    expect(calls.filter((x) => x.text.startsWith('INSERT'))).toHaveLength(1);
    expect(calls.find((x) => x.text.startsWith('INSERT'))!.params).toHaveLength(2 + 4 * 2);
    const latest = await store.latest('ch');
    expect(latest).toMatchObject({ total: 2, passedCount: 1, passed: false, failedCaseIds: ['e2'], model: 'm' });
    expect(calls.some((x) => /rollback/i.test(x.text))).toBe(false);
  });

});
