import type { EvalCorrection, PromptChange } from './eval-feedback.js';
import {
  RegressionRunner,
  type RegressionCase,
  type RegressionModelPort,
  type RegressionResultStore,
} from './regression-runner.js';

// W21: podpięcie RegressionRunnera do core z env.
// Port modelu: prosty POST kompatybilny z /chat/completions OpenAI (zwraca tekst odpowiedzi).
// Bez REGRESSION_LLM_URL runner NIE jest tworzony i trasa regresji zwraca 503 (fallback zachowany).

export interface RegressionModelConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  /** Dozwolone hosty (domyślnie wyłącznie host z `url`). */
  allowedHosts?: string[];
  /** Tylko dev: zezwala na http (domyślnie wymagany https). */
  allowInsecureHttp?: boolean;
  fetchFn?: typeof fetch;
}

/** Model: system = kandydat promptu (change.newHash), user = input przypadku; zwraca tekst zawartosci. */
export class HttpRegressionModel implements RegressionModelPort {
  name: string;
  private readonly cfg: RegressionModelConfig;
  private readonly fetchFn: typeof fetch;

  constructor(cfg: RegressionModelConfig) {
    let u: URL;
    try {
      u = new URL(cfg.url);
    } catch {
      throw new Error('model regresji: niepoprawny URL');
    }
    if (u.protocol !== 'https:' && !(cfg.allowInsecureHttp === true && u.protocol === 'http:')) {
      throw new Error('model regresji: wymagany https (http tylko z allowInsecureHttp)');
    }
    const allowed = (cfg.allowedHosts?.length ? cfg.allowedHosts : [u.hostname]).map((h) => h.toLowerCase());
    if (!allowed.includes(u.hostname.toLowerCase())) throw new Error('model regresji: host poza allowlista');
    this.cfg = cfg;
    this.name = cfg.model;
    this.fetchFn = cfg.fetchFn ?? fetch;
  }

  async generate(i: { change: PromptChange; case: RegressionCase }): Promise<string> {
    const res = await this.fetchFn(this.cfg.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.cfg.apiKey ? { authorization: `Bearer ${this.cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: this.cfg.model,
        messages: [
          { role: 'system', content: i.change.newHash },
          { role: 'user', content: i.case.input },
        ],
      }),
      redirect: 'manual',
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 30000),
    });
    if (res.status >= 300 && res.status < 400) throw new Error(`model regresji: redirect zablokowany (HTTP ${res.status})`);
    if (!res.ok) throw new Error(`model regresji HTTP ${res.status}`);
    const json = (await res.json()) as { choices?: { message?: { content?: unknown } }[] };
    const content = json.choices?.[0]?.message?.content;
    if (typeof content !== 'string') throw new Error('model regresji: niepoprawna odpowiedz (brak textu)');
    return content;
  }
}

/** Odczyt encji korekt (dowolny magazyn; PG lub in-memory). */
export interface EvalCorrectionCaseReader {
  list(): Promise<EvalCorrection[]> | EvalCorrection[];
}

/**
 * Domyślne źródło przypadków: encje eval_corrections w konwencji `procedure:<uuid>:step:<n>`.
 * Brak tresci korekt w bazie (tylko hashe), wiec input jest syntetyczny i deterministyczny
 * z encji + kodu powodu; oczekiwany wynik = afterHash korekty.
 */
export class EvalCorrectionsCaseSource {
  constructor(
    private readonly corrections: EvalCorrectionCaseReader,
    private readonly select: (c: EvalCorrection) => boolean = (c) => c.usableForEval,
  ) {}

  async list(): Promise<RegressionCase[]> {
    const rows = (await this.corrections.list()).filter(this.select);
    return rows.map((c) => ({
      id: c.id,
      entity: c.entity,
      input: `entity=${c.entity};reason=${c.reasonCode}`,
      expectedHash: c.afterHash,
    }));
  }
}

/**
 * Fabryka runnera z env:
 * - REGRESSION_LLM_URL - adres /chat/completions (wymagany; bez niego runner nie powstaje = 503),
 * - REGRESSION_LLM_MODEL - nazwa modelu (domyślnie 'regression'),
 * - REGRESSION_LLM_API_KEY - opcjonalny klucz (Bearer),
 * - REGRESSION_LLM_TIMEOUT_MS - timeout w ms (domyślnie 30000),
 * - REGRESSION_LLM_ALLOWED_HOSTS - lista hostów po przecinku (domyślnie host z URL),
 * - REGRESSION_LLM_ALLOW_HTTP=1 - tylko dev, zezwala na http.
 * Sekrety tylko z env, nigdy w kodzie.
 */
export function createRegressionRunnerFromEnv(
  env: Record<string, string | undefined>,
  deps: { corrections: EvalCorrectionCaseReader; results: RegressionResultStore },
): RegressionRunner | undefined {
  const url = env['REGRESSION_LLM_URL']?.trim();
  if (!url) return undefined;
  const t = Number(env['REGRESSION_LLM_TIMEOUT_MS']);
  const hosts = (env['REGRESSION_LLM_ALLOWED_HOSTS'] ?? '').split(',').map((h) => h.trim()).filter(Boolean);
  const model = new HttpRegressionModel({
    url,
    model: env['REGRESSION_LLM_MODEL']?.trim() || 'regression',
    ...(env['REGRESSION_LLM_API_KEY'] ? { apiKey: env['REGRESSION_LLM_API_KEY'] } : {}),
    ...(Number.isFinite(t) && t > 0 ? { timeoutMs: t } : {}),
    ...(hosts.length ? { allowedHosts: hosts } : {}),
    allowInsecureHttp: env['REGRESSION_LLM_ALLOW_HTTP'] === '1',
  });
  return new RegressionRunner({
    cases: new EvalCorrectionsCaseSource(deps.corrections),
    model,
    results: deps.results,
  });
}
