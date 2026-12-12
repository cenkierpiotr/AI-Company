import { priceBookFromEnv } from '@acos/core/llm/pricing';
import { describe, expect, it } from 'vitest';
import { PgDpaRegistry, StaticDpaRegistry } from '../src/llm/dpa-registry.js';
import { createWorkerLlmFromEnv, HttpLlmGateway, LlmGatewayError, type HttpLlmOptions } from '../src/llm/http-gateway.js';

const req = { taskId: 't', history: [{ role: 'user' as const, content: 'hej', taint: 'internal' as const }] };
const clock = { now: () => new Date('2026-12-07T10:00:00Z'), nowMs: () => 0 };
const json = (b: unknown, status = 200): Response => new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });
const anth = (tin: number, tout: number) => json({ model: 'm', content: [{ type: 'text', text: '{"kind":"final","text":"ok"}' }], usage: { input_tokens: tin, output_tokens: tout } });

function gw(fetchImpl: typeof fetch, extra: Partial<HttpLlmOptions> = {}) {
  const sleeps: number[] = [];
  const g = new HttpLlmGateway({
    provider: 'anthropic',
    baseUrl: 'https://api.test',
    apiKey: 'k',
    model: 'm',
    clock,
    pricing: priceBookFromEnv({ LLM_PRICING_JSON: '{"m":{"inPerMTok":1000,"outPerMTok":1000,"currency":"PLN"}}' }),
    fetchImpl,
    sleep: async (ms) => void sleeps.push(ms),
    ...extra,
  });
  return { g, sleeps };
}

describe('HttpLlmGateway', () => {
  it('anthropic: wysyła klucz w nagłówku, system osobno, zwraca tekst', async () => {
    let seen: { url: string; init: RequestInit } | undefined;
    const { g } = gw(async (url, init) => {
      seen = { url: String(url), init: init ?? {} };
      return anth(1, 1);
    });
    const out = await g.complete({ taskId: 't', history: [{ role: 'system', content: 'S', taint: 'trusted' as never }, ...req.history] });
    expect(JSON.parse(out)).toEqual({ kind: 'final', text: 'ok' });
    expect(seen?.url).toBe('https://api.test/v1/messages');
    expect((seen?.init.headers as Record<string, string>)['x-api-key']).toBe('k');
    const body = JSON.parse(String(seen?.init.body)) as { system: string; messages: unknown[] };
    expect(body.system).toBe('S');
    expect(body.messages).toHaveLength(1);
  });

  it('openai-compatible: parsuje choices i usage', async () => {
    const { g } = gw(async () => json({ choices: [{ message: { content: 'txt' } }], usage: { prompt_tokens: 2, completion_tokens: 3 } }), {
      provider: 'openai-compatible',
    });
    expect(await g.complete(req)).toBe('txt');
    expect(g.usage().dayTokens).toBe(5);
  });

  it('retry: 503 i 429 ponawiane z backoffem, potem sukces', async () => {
    let n = 0;
    const { g, sleeps } = gw(async () => (++n < 3 ? json({}, n === 1 ? 503 : 429) : anth(1, 1)), { backoffBaseMs: 10 });
    await g.complete(req);
    expect(n).toBe(3);
    expect(sleeps).toEqual([10, 20]);
  });

  it('retry: 400 nie jest ponawiany; po wyczerpaniu prób błąd', async () => {
    let n = 0;
    const a = gw(async () => (n++, json({}, 400)));
    await expect(a.g.complete(req)).rejects.toMatchObject({ code: 'PROVIDER_ERROR', status: 400 });
    expect(n).toBe(1);
    n = 0;
    const b = gw(async () => (n++, json({}, 500)), { maxRetries: 2 });
    await expect(b.g.complete(req)).rejects.toBeInstanceOf(LlmGatewayError);
    expect(n).toBe(3);
  });

  it('timeout: przerywa zawieszone żądanie i zgłasza TIMEOUT', async () => {
    const hang: typeof fetch = (_u, init) =>
      new Promise((_r, rej) => init?.signal?.addEventListener('abort', () => rej(new Error('aborted'))));
    const { g } = gw(hang, { timeoutMs: 5, maxRetries: 1 });
    await expect(g.complete(req)).rejects.toMatchObject({ code: 'TIMEOUT' });
  });

  it('limit PLN faktycznie blokuje (cena tokena > 0)', async () => {
    let calls = 0;
    // 1000 PLN za 1 mln tokenów => 1000 tok in + 1000 out = 2 PLN = 200 gr za wywołanie
    const { g } = gw(async () => (calls++, anth(1000, 1000)), { limits: { dailyCostMinor: 300, monthlyCostMinor: 100_000, dailyTokens: 1e9 } });
    await g.complete(req);
    await g.complete(req);
    expect(g.usage().dayCostMinor).toBe(400);
    await expect(g.complete(req)).rejects.toMatchObject({ code: 'BUDGET_EXCEEDED' });
    expect(calls).toBe(2);
  });

  it('cennik USD przeliczany kursem z ENV', async () => {
    const pb = priceBookFromEnv({ LLM_PRICING_JSON: '{"x":{"inPerMTok":1,"outPerMTok":2,"currency":"USD"}}', LLM_USD_PLN_RATE: '4' });
    expect(pb.costMinor('x', 1_000_000, 1_000_000)).toBe(1200); // (1+2) USD * 4 = 12 PLN
    expect(() => priceBookFromEnv({ LLM_PRICING_JSON: '{"x":{"inPerMTok":1,"outPerMTok":2,"currency":"USD"}}' })).toThrow(/LLM_USD_PLN_RATE/);
    expect(priceBookFromEnv({}).costMinor('nieznany', 1_000_000, 0)).toBe(1500); // cena zastępcza, nigdy 0
  });
});

describe('createWorkerLlmFromEnv', () => {
  it('dev: domyślnie fake', async () => {
    const g = createWorkerLlmFromEnv({}, clock);
    expect(JSON.parse(await g.complete(req)).kind).toBe('final');
  });
  it('produkcja: brak providera, fake lub brak klucza = błąd startu', () => {
    expect(() => createWorkerLlmFromEnv({ NODE_ENV: 'production' }, clock)).toThrow(/ACOS_LLM_PROVIDER/);
    expect(() => createWorkerLlmFromEnv({ NODE_ENV: 'production', ACOS_LLM_PROVIDER: 'fake' }, clock)).toThrow(/produkcji/);
    expect(() => createWorkerLlmFromEnv({ NODE_ENV: 'production', ACOS_LLM_PROVIDER: 'fake', ACOS_LLM_ALLOW_FAKE: '1' }, clock)).not.toThrow();
    expect(() => createWorkerLlmFromEnv({ NODE_ENV: 'production', ACOS_LLM_PROVIDER: 'anthropic', ACOS_LLM_MODEL: 'm' }, clock)).toThrow(/klucza/);
  });
  it('anthropic z kluczem, modelem i rejestrem DPA tworzy bramę HTTP; openai-compatible wymaga URL', () => {
    const env = { ACOS_LLM_PROVIDER: 'anthropic', ACOS_LLM_API_KEY: 'k', ACOS_LLM_MODEL: 'm' };
    const deps = { dpa: new StaticDpaRegistry(['anthropic']) };
    const g = createWorkerLlmFromEnv(env, clock, deps);
    expect(g).toBeInstanceOf(HttpLlmGateway);
    expect(g.external).toBe(true);
    expect(() => createWorkerLlmFromEnv({ ...env, ACOS_LLM_PROVIDER: 'openai-compatible' }, clock, deps)).toThrow(/BASE_URL/);
  });
  it('bramka DPA: zewnętrzny dostawca bez rejestru DPA to błąd startu, a sama flaga env nie wystarcza (fail-closed)', () => {
    const env = { ACOS_LLM_PROVIDER: 'anthropic', ACOS_LLM_API_KEY: 'k', ACOS_LLM_MODEL: 'm' };
    expect(() => createWorkerLlmFromEnv(env, clock)).toThrow(/umów powierzenia/);
    expect(() => createWorkerLlmFromEnv({ ...env, ACOS_LLM_EXTERNAL_DPA_CONFIRMED: '1' }, clock)).toThrow(/umów powierzenia/);
    const oc = { ...env, ACOS_LLM_PROVIDER: 'openai-compatible', ACOS_LLM_BASE_URL: 'https://llm.example' };
    expect(() => createWorkerLlmFromEnv(oc, clock)).toThrow(/umów powierzenia/);
  });
  it('DPA w rejestrze: brak wpisu blokuje KAŻDE wywołanie (dostawca niewywołany), wpis odblokowuje', async () => {
    let calls = 0;
    const f: typeof fetch = async () => {
      calls++;
      return anth(1, 1);
    };
    const empty = gw(f, { external: true, dpa: new StaticDpaRegistry([]), processorName: 'anthropic' });
    await expect(empty.g.complete(req)).rejects.toMatchObject({ code: 'DPA_NOT_CONFIRMED' });
    expect(calls).toBe(0);
    const noReg = gw(f, { external: true, processorName: 'anthropic' });
    await expect(noReg.g.complete(req)).rejects.toMatchObject({ code: 'DPA_NOT_CONFIRMED' });
    const ok = gw(f, { external: true, dpa: new StaticDpaRegistry(['Anthropic']), processorName: 'anthropic' });
    expect(await ok.g.complete(req)).toContain('final');
    expect(calls).toBe(1);
  });
  it('PgDpaRegistry: tylko scope=llm z podpisanym DPA, cache pozytywny, błąd bazy = brak potwierdzenia', async () => {
    let n = 0;
    let mode: 'ok' | 'none' | 'err' = 'ok';
    const db = {
      query: async (sql: string, params?: unknown[]) => {
        n++;
        expect(sql).toContain("scope = 'llm'");
        expect(sql).toContain('dpa_signed_at IS NOT NULL');
        expect(params).toEqual(['anthropic']);
        if (mode === 'err') throw new Error('db');
        return { rows: mode === 'ok' ? [{ '?column?': 1 }] : [] };
      },
    };
    let t = 0;
    const reg = new PgDpaRegistry(db, 1000, () => t);
    expect(await reg.isConfirmed('Anthropic')).toBe(true);
    expect(await reg.isConfirmed('anthropic')).toBe(true);
    expect(n).toBe(1);
    t = 2000;
    mode = 'none';
    expect(await reg.isConfirmed('anthropic')).toBe(false);
    mode = 'err';
    expect(await reg.isConfirmed('anthropic')).toBe(false);
  });
  it('bramka DPA: lokalny endpoint (loopback) i fake nie wymagają potwierdzenia', () => {
    const local = { ACOS_LLM_PROVIDER: 'openai-compatible', ACOS_LLM_API_KEY: 'k', ACOS_LLM_MODEL: 'm', ACOS_LLM_BASE_URL: 'http://127.0.0.1:11434/v1' };
    expect(createWorkerLlmFromEnv(local, clock)).toBeInstanceOf(HttpLlmGateway);
    expect(createWorkerLlmFromEnv({}, clock)).toBeDefined();
  });
});
