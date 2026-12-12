import { pathToFileURL } from 'node:url';
import type { ActorKind } from '@acos/contracts';
import { GENESIS_HASH, computeEntryHash, formatTs } from './hash.js';
import type { AuditPool } from './pool.js';

export interface AuditRow {
  seq: number | string;
  prev_hash: string;
  entry_hash: string;
  actor: string;
  actor_kind: ActorKind;
  action: string;
  meta: Record<string, unknown>;
  pii_ref: string | null;
  payload_hash: string;
  ts: Date;
}

export type VerifyResult =
  | { ok: true; checked: number }
  | { ok: false; brokenAtSeq: number; reason: string };

export interface VerifyOptions {
  batchSize?: number;
}

// Przechodzi cały łańcuch w paczkach i porównuje z audit_head. Nie wymaga klucza audytu:
// payload_hash jest wejściem entry_hash, a nie jest przeliczany (payloadu nie przechowujemy).
export async function verifyChain(pool: AuditPool, opts: VerifyOptions = {}): Promise<VerifyResult> {
  const batch = opts.batchSize ?? 1000;
  let prevHash = GENESIS_HASH;
  let expectedSeq = 1;
  let checked = 0;
  let after = 0;
  for (;;) {
    const { rows } = await pool.query(
      `SELECT seq, prev_hash, entry_hash, actor, actor_kind, action, meta, pii_ref, payload_hash, ts
       FROM audit_log WHERE seq > $1 ORDER BY seq LIMIT $2`,
      [after, batch],
    );
    if (rows.length === 0) break;
    for (const r of rows as AuditRow[]) {
      const seq = Number(r.seq);
      if (seq !== expectedSeq) return { ok: false, brokenAtSeq: expectedSeq, reason: `Luka w seq: oczekiwano ${expectedSeq}, jest ${seq}` };
      if (r.prev_hash !== prevHash) return { ok: false, brokenAtSeq: seq, reason: 'prev_hash nie wskazuje na poprzedni wpis' };
      const recomputed = computeEntryHash({
        prevHash: r.prev_hash, payloadHash: r.payload_hash, actor: r.actor, actorKind: r.actor_kind,
        action: r.action, piiRef: r.pii_ref, meta: r.meta, ts: formatTs(r.ts),
      });
      if (recomputed !== r.entry_hash) return { ok: false, brokenAtSeq: seq, reason: 'entry_hash nie zgadza się z zawartością wpisu' };
      prevHash = r.entry_hash;
      expectedSeq = seq + 1;
      checked++;
      after = seq;
    }
  }
  const head = (await pool.query('SELECT last_hash, seq FROM audit_head WHERE id = 1')).rows[0] as
    | { last_hash: string; seq: number | string }
    | undefined;
  if (head && (head.last_hash !== prevHash || Number(head.seq) !== checked)) {
    return { ok: false, brokenAtSeq: checked + 1, reason: 'Głowa audit_head nie zgadza się z końcem łańcucha (obcięcie lub dopisek poza łańcuchem)' };
  }
  return { ok: true, checked };
}

export type VerifyReport =
  | { ok: true; length: number }
  | { ok: false; brokenAtSeq: number; reason: string };

// Postać wyjściowa dla CLI i API: długość łańcucha zamiast liczby sprawdzonych wpisów.
export async function verifyChainReport(pool: AuditPool, opts: VerifyOptions = {}): Promise<VerifyReport> {
  const r = await verifyChain(pool, opts);
  return r.ok ? { ok: true, length: r.checked } : r;
}

// CLI: node dist/audit/verify.js  (DATABASE_URL albo POSTGRES_HOST/USER/DB, POSTGRES_PASSWORD_FILE). Kod wyjścia 1 przy ok:false.
async function cli(): Promise<void> {
  const { default: pg } = await import('pg');
  const { readFileSync } = await import('node:fs');
  const env = process.env;
  const need = (n: string): string => {
    const v = env[n];
    if (!v) throw new Error(`Brak zmiennej ${n}`);
    return v;
  };
  // DATABASE_URL (np. restore-test.sh na odtworzonej bazie) ma pierwszenstwo przed POSTGRES_*.
  const pool = env['DATABASE_URL']
    ? new pg.Pool({ connectionString: env['DATABASE_URL'], max: 1 })
    : await (async () => {
        const { resolveRuntimeDbConfig } = await import('../db-runtime.js');
        const c = resolveRuntimeDbConfig(env, (f) => readFileSync(need(f), 'utf8').trim());
        return new pg.Pool({ host: c.host, user: c.user, database: c.database, password: c.password, max: 1 });
      })();
  try {
    if (process.argv.includes('--with-anchors')) {
      const { FileWormStore, verifyWithAnchors } = await import('./anchor.js');
      const { join } = await import('node:path');
      const r = await verifyWithAnchors(pool, new FileWormStore(join(need('AUDIT_WORM_DIR'), 'anchors.jsonl')));
      process.stdout.write(
        `${JSON.stringify(r.ok ? r : { ok: false, broken_at_seq: r.brokenAtSeq, anchor_seq: r.anchorSeq, reason: r.reason })}\n`,
      );
      process.exitCode = r.ok ? 0 : 1;
      return;
    }
    const r = await verifyChainReport(pool);
    process.stdout.write(`${JSON.stringify(r.ok ? r : { ok: false, broken_at_seq: r.brokenAtSeq, reason: r.reason })}\n`);
    process.exitCode = r.ok ? 0 : 1;
  } finally {
    await pool.end();
  }
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  cli().catch((e: unknown) => {
    process.stderr.write(`verify-chain: ${e instanceof Error ? e.message : String(e)}\n`);
    process.exitCode = 2;
  });
}
