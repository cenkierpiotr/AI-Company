import { createHash } from 'node:crypto';
import type { Embedder } from './embed-job.js';

// W20: implementacje portu Embedder. Domyslnie wylaczony (brak URL): wyszukiwanie dziala na samym FTS.
export const KB_EMBED_DIM = 1024; // zgodne z kb_chunks.embedding vector(1024)

export interface HttpEmbedderConfig {
  url: string;
  model: string;
  apiKey?: string;
  timeoutMs?: number;
  dim?: number;
  fetchFn?: typeof fetch;
}

/** Klient endpointu zgodnego z OpenAI POST /v1/embeddings. Bledy sa rzucane (wywolujacy degraduje do FTS). */
export class HttpEmbedder implements Embedder {
  constructor(private readonly cfg: HttpEmbedderConfig) {}

  async embed(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const f = this.cfg.fetchFn ?? fetch;
    const dim = this.cfg.dim ?? KB_EMBED_DIM;
    const res = await f(this.cfg.url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(this.cfg.apiKey ? { authorization: `Bearer ${this.cfg.apiKey}` } : {}),
      },
      body: JSON.stringify({ model: this.cfg.model, input: texts }),
      signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 5000),
    });
    if (!res.ok) throw new Error(`embedder HTTP ${res.status}`);
    const json = (await res.json()) as { data?: { index?: number; embedding?: unknown }[] };
    const data = json.data;
    if (!Array.isArray(data) || data.length !== texts.length) throw new Error('embedder: niepoprawna liczba wektorow');
    const sorted = [...data].sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
    return sorted.map((d) => {
      const e = d.embedding;
      if (!Array.isArray(e) || e.length !== dim || !e.every((x) => typeof x === 'number' && Number.isFinite(x))) {
        throw new Error(`embedder: wektor o wymiarze innym niz ${dim}`);
      }
      return e as number[];
    });
  }
}

/** Deterministyczny embedder do testow: hash tekstu rozpiety na wektor jednostkowy. */
export class FakeEmbedder implements Embedder {
  calls = 0;
  constructor(private readonly dim = KB_EMBED_DIM) {}
  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    return texts.map((t) => {
      const v: number[] = [];
      for (let i = 0; v.length < this.dim; i++) {
        const h = createHash('sha256').update(`${i}:${t}`).digest();
        for (let j = 0; j + 1 < h.length && v.length < this.dim; j += 2) v.push(h.readUInt16BE(j) / 32768 - 1);
      }
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / n);
    });
  }
}

/** Z env: KB_EMBEDDER_URL i KB_EMBEDDER_MODEL (oba wymagane do wlaczenia), KB_EMBEDDER_API_KEY, KB_EMBEDDER_TIMEOUT_MS. */
export function createEmbedderFromEnv(env: Record<string, string | undefined>): Embedder | undefined {
  const url = env['KB_EMBEDDER_URL']?.trim();
  const model = env['KB_EMBEDDER_MODEL']?.trim();
  if (!url || !model) return undefined;
  const t = Number(env['KB_EMBEDDER_TIMEOUT_MS']);
  return new HttpEmbedder({
    url,
    model,
    ...(env['KB_EMBEDDER_API_KEY'] ? { apiKey: env['KB_EMBEDDER_API_KEY'] } : {}),
    ...(Number.isFinite(t) && t > 0 ? { timeoutMs: t } : {}),
  });
}
