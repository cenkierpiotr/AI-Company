// M5-T04: zadanie embeddingow z guardem ciszy nocnej 19:00-06:55 (Europe/Warsaw, wymuszona strefa).
export function warsawHm(now: Date): number {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(now);
  const h = Number(parts.find((p) => p.type === 'hour')?.value ?? '0');
  const m = Number(parts.find((p) => p.type === 'minute')?.value ?? '0');
  return h * 100 + m;
}

export function isQuietHours(now: Date): boolean {
  const hm = warsawHm(now);
  return hm >= 1900 || hm < 655;
}

export interface EmbedQueueItem { articleId: string; body: string }
export interface Embedder { embed(texts: string[]): Promise<number[][]> }
export interface EmbedStore {
  claim(limit: number): Promise<EmbedQueueItem[]>;
  saveChunks(articleId: string, chunks: { content: string; embedding: number[] }[]): Promise<void>;
}

export function chunkText(body: string, max = 800): string[] {
  const paras = body.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
  const out: string[] = [];
  let cur = '';
  for (const p of paras) {
    if (cur && cur.length + p.length + 2 > max) { out.push(cur); cur = p; } else { cur = cur ? `${cur}\n\n${p}` : p; }
  }
  if (cur) out.push(cur);
  return out;
}

export type EmbedRun = { status: 'skipped_quiet' } | { status: 'done'; processed: number };

export async function runEmbedJob(deps: { store: EmbedStore; embedder: Embedder; now: () => Date; batch?: number }): Promise<EmbedRun> {
  if (isQuietHours(deps.now())) return { status: 'skipped_quiet' };
  const items = await deps.store.claim(deps.batch ?? 10);
  for (const it of items) {
    const chunks = chunkText(it.body);
    const vecs = await deps.embedder.embed(chunks);
    await deps.store.saveChunks(it.articleId, chunks.map((content, i) => ({ content, embedding: vecs[i] ?? [] })));
  }
  return { status: 'done', processed: items.length };
}
