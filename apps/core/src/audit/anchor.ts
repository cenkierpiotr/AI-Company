import type { Clock } from '@acos/contracts';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { isQuietHours, type NightModeSettings } from '../settings/night-mode.js';
import { canonicalize } from './canonical.js';
import { GENESIS_HASH } from './hash.js';
import type { AuditPool } from './pool.js';
import { verifyChain } from './verify.js';

/** Kotwica: hash głowy łańcucha audytu w chwili anchoredAt (bez danych osobowych). */
export interface AnchorInput {
  seq: number;
  chainHeadHash: string;
  anchoredAt: string;
}
export interface AnchorRecord extends AnchorInput {
  prevRecordHash: string;
  recordHash: string;
}

const recordHash = (prev: string, a: AnchorInput): string =>
  createHash('sha256').update(prev + canonicalize({ anchoredAt: a.anchoredAt, chainHeadHash: a.chainHeadHash, seq: a.seq })).digest('hex');

/** Magazyn WORM: tylko dopisywanie. Odczyt weryfikuje własny łańcuch rekordów. */
export interface WormStore {
  append(a: AnchorInput): Promise<AnchorRecord>;
  readAll(): Promise<AnchorRecord[]>;
}

function checkRecords(records: AnchorRecord[]): AnchorRecord[] {
  let prev = GENESIS_HASH;
  for (const r of records) {
    if (r.prevRecordHash !== prev || r.recordHash !== recordHash(prev, r)) {
      throw new Error(`WORM: naruszony łańcuch rekordów przy seq ${r.seq}`);
    }
    prev = r.recordHash;
  }
  return records;
}

export class MemoryWormStore implements WormStore {
  private records: AnchorRecord[] = [];
  async append(a: AnchorInput): Promise<AnchorRecord> {
    const prev = this.records.at(-1)?.recordHash ?? GENESIS_HASH;
    const r: AnchorRecord = { ...a, prevRecordHash: prev, recordHash: recordHash(prev, a) };
    this.records.push(r);
    return r;
  }
  async readAll(): Promise<AnchorRecord[]> {
    return checkRecords([...this.records]);
  }
}

/** Plik JSONL; ochronę przed edycją zapewnia `chattr +a` na poziomie systemu (runbook audit-anchor). */
export class FileWormStore implements WormStore {
  constructor(private readonly path: string) {}
  async append(a: AnchorInput): Promise<AnchorRecord> {
    const prev = (await this.readAll()).at(-1)?.recordHash ?? GENESIS_HASH;
    const r: AnchorRecord = {
      seq: a.seq, chainHeadHash: a.chainHeadHash, anchoredAt: a.anchoredAt, prevRecordHash: prev, recordHash: recordHash(prev, a),
    };
    await mkdir(dirname(this.path), { recursive: true });
    await appendFile(this.path, `${JSON.stringify(r)}\n`, { flag: 'a' });
    return r;
  }
  async readAll(): Promise<AnchorRecord[]> {
    let text: string;
    try {
      text = await readFile(this.path, 'utf8');
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return [];
      throw e;
    }
    const records = text.split('\n').filter((l) => l.length > 0).map((l) => JSON.parse(l) as AnchorRecord);
    return checkRecords(records);
  }
}

/** Klient OpenTimestamps: wysyła wyłącznie hash, zwraca dowód. */
export interface OtsClient {
  submit(hashHex: string): Promise<Buffer>;
}

export interface AnchorServiceDeps {
  pool: AuditPool;
  worm: WormStore;
  clock: Clock;
  /** Ustawienia ciszy nocnej instancji; godzina liczona w strefie z ustawień, nie w strefie procesu. */
  nightMode: () => NightModeSettings | Promise<NightModeSettings>;
  ots?: OtsClient;
}

export type AnchorOutcome = 'anchored' | 'unchanged' | 'quiet' | 'empty';
const DAY_MS = 86_400_000;

export class AnchorService {
  constructor(private readonly deps: AnchorServiceDeps) {}

  private async quiet(): Promise<boolean> {
    return isQuietHours(this.deps.clock.now(), await this.deps.nightMode());
  }

  /** Zapisuje bieżącą głowę do WORM (lokalnie, bez sieci) i kolejkuje dzienne kotwiczenie OTS. */
  async anchorOnce(): Promise<AnchorOutcome> {
    if (await this.quiet()) return 'quiet';
    const { pool, worm, clock } = this.deps;
    const head = (await pool.query('SELECT last_hash, seq FROM audit_head WHERE id = 1')).rows[0] as
      | { last_hash: string; seq: number | string }
      | undefined;
    const seq = Number(head?.seq ?? 0);
    if (!head || seq === 0) return 'empty';
    const last = (await worm.readAll()).at(-1);
    if (last && last.seq === seq && last.chainHeadHash === head.last_hash) return 'unchanged';
    const at = clock.now().toISOString();
    await worm.append({ seq, chainHeadHash: head.last_hash, anchoredAt: at });
    await pool.query(
      `INSERT INTO audit_anchors (chain_head_hash, seq, anchored_at, store, status)
       VALUES ($1, $2, $3, 'worm', 'confirmed') ON CONFLICT (store, seq) DO NOTHING RETURNING id`,
      [head.last_hash, seq, at, 'worm', 'confirmed'],
    );
    if (this.deps.ots) {
      const prev = (await pool.query("SELECT max(anchored_at) AS at FROM audit_anchors WHERE store = $1", ['ots'])).rows[0] as
        | { at: string | Date | null }
        | undefined;
      if (!prev?.at || clock.nowMs() - new Date(prev.at).getTime() >= DAY_MS) {
        await pool.query(
          `INSERT INTO audit_anchors (chain_head_hash, seq, anchored_at, store, status)
           VALUES ($1, $2, $3, 'ots', 'pending') ON CONFLICT (store, seq) DO NOTHING RETURNING id`,
          [head.last_hash, seq, at, 'ots', 'pending'],
        );
      }
    }
    return 'anchored';
  }

  /** Opróżnia kolejkę OTS. Poza ciszą nocną; awaria sieci zostawia wpis jako pending i nie rzuca. */
  async flushOts(): Promise<{ confirmed: number; failed: number }> {
    const out = { confirmed: 0, failed: 0 };
    const { ots, pool } = this.deps;
    if (!ots || (await this.quiet())) return out;
    const pending = (await pool.query(
      "SELECT id, chain_head_hash FROM audit_anchors WHERE store = 'ots' AND status = 'pending' ORDER BY id",
    )).rows as Array<{ id: number | string; chain_head_hash: string }>;
    for (const p of pending) {
      try {
        const proof = await ots.submit(p.chain_head_hash);
        await pool.query("UPDATE audit_anchors SET status = 'confirmed', proof = $2 WHERE id = $1", [p.id, proof]);
        out.confirmed++;
      } catch {
        out.failed++;
      }
    }
    return out;
  }

  /** Jedno okrążenie zadania godzinnego. Błędy egressu nigdy nie blokują audytu. */
  async tick(): Promise<{ anchor: AnchorOutcome; ots: { confirmed: number; failed: number } }> {
    const anchor = await this.anchorOnce();
    const ots = await this.flushOts();
    return { anchor, ots };
  }

  /** Uruchamia zadanie cykliczne (domyślnie co godzinę). Zwraca funkcję zatrzymującą. */
  start(onError: (e: unknown) => void, intervalMs = 3_600_000): () => void {
    const run = (): void => void this.tick().catch(onError);
    run();
    const t = setInterval(run, intervalMs);
    t.unref();
    return () => clearInterval(t);
  }
}

export type AnchorVerifyResult =
  | { ok: true; checked: number; anchors: number }
  | { ok: false; reason: string; brokenAtSeq?: number; anchorSeq?: number };

/** Weryfikacja łańcucha oraz zgodności każdej kotwicy z WORM z wpisem o tym samym seq. */
export async function verifyWithAnchors(pool: AuditPool, worm: WormStore): Promise<AnchorVerifyResult> {
  const chain = await verifyChain(pool);
  if (!chain.ok) return chain;
  const anchors = await worm.readAll();
  for (const a of anchors) {
    const row = (await pool.query('SELECT seq, entry_hash FROM audit_log WHERE seq = $1', [a.seq])).rows[0] as
      | { entry_hash: string }
      | undefined;
    if (!row) return { ok: false, anchorSeq: a.seq, reason: `Łańcuch krótszy niż kotwica (brak wpisu seq ${a.seq})` };
    if (row.entry_hash !== a.chainHeadHash) {
      return { ok: false, anchorSeq: a.seq, reason: `entry_hash wpisu seq ${a.seq} różni się od kotwicy (łańcuch przepisany)` };
    }
  }
  return { ok: true, checked: chain.checked, anchors: anchors.length };
}
