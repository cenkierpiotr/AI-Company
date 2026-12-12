import type { Clock } from '@acos/contracts';
import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';

export const CODE_TTL_MS = 10 * 60_000;
// Bez znakow mylacych (0/O, 1/I): kod jest przepisywany z e-maila/telefonu.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export const CODE_LENGTH = 8;

export interface CodeRow {
  codeHash: string;
  inboxItemId: string;
  payloadHash: string;
  expiresAt: Date;
  usedAt: Date | null;
}

/** Port magazynu kodow (adapter Postgres na tabeli approval_codes, migracja 0027). */
export interface CodeStore {
  insert(row: CodeRow): Promise<void>;
  get(codeHash: string): Promise<CodeRow | null>;
  /** Atomowo: ustawia used_at tylko gdy jeszcze null. Zwraca czy to to wywolanie spalilo kod. */
  markUsed(codeHash: string, at: Date): Promise<boolean>;
}

export class InMemoryCodeStore implements CodeStore {
  private rows = new Map<string, CodeRow>();
  async insert(row: CodeRow): Promise<void> {
    this.rows.set(row.codeHash, { ...row });
  }
  async get(codeHash: string): Promise<CodeRow | null> {
    const r = this.rows.get(codeHash);
    return r ? { ...r } : null;
  }
  async markUsed(codeHash: string, at: Date): Promise<boolean> {
    const r = this.rows.get(codeHash);
    if (!r || r.usedAt !== null) return false;
    r.usedAt = at;
    return true;
  }
}

export type CodeCheck =
  | { ok: true; row: CodeRow }
  | { ok: false; reason: 'unknown' | 'expired' | 'used' | 'wrong_item' | 'hash_mismatch' };

export interface CodeDeps {
  clock: Clock;
  store: CodeStore;
  pepper: string;
  ttlMs?: number;
}

export class ApprovalCodeService {
  constructor(private readonly deps: CodeDeps) {
    if (deps.pepper.length < 32) throw new Error('pepper kodow potwierdzen musi miec min. 32 znaki');
  }

  hash(code: string): string {
    return createHmac('sha256', this.deps.pepper).update(code.trim().toUpperCase()).digest('hex');
  }

  async issue(inboxItemId: string, payloadHash: string): Promise<{ code: string; expiresAt: Date }> {
    let code = '';
    for (let i = 0; i < CODE_LENGTH; i++) code += ALPHABET[randomInt(ALPHABET.length)];
    const expiresAt = new Date(this.deps.clock.now().getTime() + (this.deps.ttlMs ?? CODE_TTL_MS));
    await this.deps.store.insert({ codeHash: this.hash(code), inboxItemId, payloadHash, expiresAt, usedAt: null });
    return { code, expiresAt };
  }

  /** Sprawdza kod bez spalania (spalenie dopiero po przejsciu pozostalych bramek). */
  async check(code: string, inboxItemId: string, payloadHash: string): Promise<CodeCheck> {
    const row = await this.deps.store.get(this.hash(code));
    if (!row) return { ok: false, reason: 'unknown' };
    if (row.usedAt !== null) return { ok: false, reason: 'used' };
    if (this.deps.clock.now().getTime() > row.expiresAt.getTime()) return { ok: false, reason: 'expired' };
    if (row.inboxItemId !== inboxItemId) return { ok: false, reason: 'wrong_item' };
    if (!safeEqualHex(row.payloadHash, payloadHash)) return { ok: false, reason: 'hash_mismatch' };
    return { ok: true, row };
  }

  async consume(row: CodeRow): Promise<boolean> {
    return this.deps.store.markUsed(row.codeHash, this.deps.clock.now());
  }
}

function safeEqualHex(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
