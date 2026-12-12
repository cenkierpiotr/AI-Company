import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { PromptChangeGate, InMemoryEvalCorrectionStore, hashText } from '../../src/canvas/eval-feedback.js';
import { registerEvalRoutes } from '../../src/canvas/eval-routes.js';
import {
  InMemoryRegressionResultStore,
  RegressionRunner,
  type RegressionCase,
  type RegressionModelPort,
} from '../../src/canvas/regression-runner.js';

const UUID = '22222222-2222-4222-8222-222222222222';
const mkCase = (n: number, expected: string): RegressionCase => ({
  id: `c${n}`, entity: `procedure:${UUID}:step:${n}`, input: `in${n}`, expectedHash: hashText(expected),
});
// Deterministyczny fake: wynik = "out:<input>", ewentualnie zepsuty lub rzucajacy dla wskazanych wejsc.
const fakeModel = (bad: string[] = [], boom: string[] = []): RegressionModelPort => ({
  generate: async ({ case: c }) => {
    if (boom.includes(c.input)) throw new Error('siec');
    return bad.includes(c.input) ? 'zle' : `out:${c.input}`;
  },
});
const change = () => new PromptChangeGate().propose({ promptId: 'p1', newHash: 'h', proposedBy: 'agent-1' });

describe('RegressionRunner', () => {
  const cases = [mkCase(1, 'out:in1'), mkCase(2, 'out:in2'), mkCase(3, 'out:in3'), mkCase(4, 'out:in4')];

  it('zielony gdy wszystkie przypadki zaliczone, zapisuje wynik', async () => {
    const results = new InMemoryRegressionResultStore();
    const r = await new RegressionRunner({ cases: { list: () => cases }, model: fakeModel(), results }).run(change());
    expect(r).toMatchObject({ passed: true, total: 4, passedCount: 4, failedCount: 0, passRate: 1, threshold: 1 });
    expect(results.latest(r.changeId)).toEqual(r);
  });

  it('czerwony przy porazce i bledzie modelu; prog obniza wymaganie', async () => {
    const results = new InMemoryRegressionResultStore();
    const deps = { cases: { list: () => cases }, model: fakeModel(['in2'], ['in3']), results };
    const strict = await new RegressionRunner(deps).run(change());
    expect(strict).toMatchObject({ passed: false, passedCount: 2, failedCaseIds: ['c2', 'c3'] });
    const lax = await new RegressionRunner({ ...deps, threshold: 0.5 }).run(change());
    expect(lax.passed).toBe(true);
  });

  it('zero przypadkow nie jest zielone; zly prog i zla encja odrzucone', async () => {
    const results = new InMemoryRegressionResultStore();
    const empty = await new RegressionRunner({ cases: { list: () => [] }, model: fakeModel(), results }).run(change());
    expect(empty).toMatchObject({ passed: false, total: 0, passRate: 0 });
    expect(() => new RegressionRunner({ cases: { list: () => [] }, model: fakeModel(), results, threshold: 0 })).toThrow();
    const badEntity = { ...cases[0]!, entity: 'mail:1' };
    await expect(
      new RegressionRunner({ cases: { list: () => [badEntity] }, model: fakeModel(), results }).run(change()),
    ).rejects.toThrow();
  });
});

describe('trasa regresji z runnerem', () => {
  const setup = (withRunner: boolean, bad: string[] = []) => {
    const app = Fastify();
    const changes = new PromptChangeGate();
    registerEvalRoutes(app, {
      corrections: new InMemoryEvalCorrectionStore(),
      changes,
      authenticate: async () => ({ id: '11111111-1111-4111-8111-111111111111', role: 'admin' }),
      ...(withRunner
        ? {
            regressionRunner: new RegressionRunner({
              cases: { list: () => [mkCase(1, 'out:in1')] },
              model: fakeModel(bad),
              results: new InMemoryRegressionResultStore(),
            }),
          }
        : {}),
    });
    return { app, c: changes.propose({ promptId: 'p1', newHash: 'h', proposedBy: 'a' }) };
  };
  const post = (app: ReturnType<typeof Fastify>, id: string, a: string) =>
    app.inject({ method: 'POST', url: `/api/v1/prompt-changes/${id}/${a}` });

  it('503 bez runnera, 200 z runnerem', async () => {
    const a = setup(false);
    expect((await post(a.app, a.c.id, 'regression')).statusCode).toBe(503);
    const b = setup(true);
    const res = await post(b.app, b.c.id, 'regression');
    expect(res.statusCode).toBe(200);
    expect(res.json().regression_passed).toBe(true);
  });

  it('aktywacja wymaga zielonej regresji', async () => {
    const red = setup(true, ['in1']);
    await post(red.app, red.c.id, 'regression');
    await post(red.app, red.c.id, 'approve');
    expect((await post(red.app, red.c.id, 'activate')).statusCode).toBe(409);
    const green = setup(true);
    await post(green.app, green.c.id, 'regression');
    await post(green.app, green.c.id, 'approve');
    expect((await post(green.app, green.c.id, 'activate')).statusCode).toBe(200);
  });
});
