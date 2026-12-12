import { describe, expect, it } from 'vitest';
import { hashText } from '../../src/canvas/eval-feedback.js';
import { HttpRegressionModel, createRegressionRunnerFromEnv } from '../../src/canvas/index.js';

const change = { newHash: hashText('p') } as never;
const c = { id: 'c1', entity: 'e', input: 'i', expectedHash: 'h' };

describe('F-10: SSRF w HttpRegressionModel', () => {
  it('odrzuca http bez allowInsecureHttp i niepoprawny URL', () => {
    expect(() => new HttpRegressionModel({ url: 'http://x/v1', model: 'm' })).toThrow(/https/);
    expect(() => new HttpRegressionModel({ url: 'nie-url', model: 'm' })).toThrow(/URL/);
  });
  it('odrzuca host poza allowlista', () => {
    expect(() => new HttpRegressionModel({ url: 'https://evil.example/v1', model: 'm', allowedHosts: ['llm.example'] })).toThrow(/allowlista/);
  });
  it('wysyla redirect:manual i blokuje 302', async () => {
    let seen: RequestInit | undefined;
    const f = (async (_u: unknown, init?: RequestInit) => {
      seen = init;
      return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/' } });
    }) as typeof fetch;
    const m = new HttpRegressionModel({ url: 'https://llm.example/v1', model: 'm', fetchFn: f });
    await expect(m.generate({ change, case: c })).rejects.toThrow(/redirect zablokowany/);
    expect(seen?.redirect).toBe('manual');
  });
  it('fabryka z env: http bez flagi rzuca, z REGRESSION_LLM_ALLOW_HTTP=1 przechodzi', () => {
    const deps = { corrections: { list: () => [] }, results: { save: () => {}, latest: () => undefined } };
    expect(() => createRegressionRunnerFromEnv({ REGRESSION_LLM_URL: 'http://x/v1' }, deps)).toThrow(/https/);
    expect(createRegressionRunnerFromEnv({ REGRESSION_LLM_URL: 'http://x/v1', REGRESSION_LLM_ALLOW_HTTP: '1' }, deps)).toBeDefined();
  });
});
