import type { Queryable } from '../safety/counter-store.js';
import { insertRow, selectAll, selectOne, updateRow } from '../w53-common/pg-rows.js';
import type { Mention, Statement, StatementStatus } from './types.js';

export interface PrStore {
  /** Idempotentnie po (kind, title) wsrod niezrzuconych (nie rejected): zwraca istniejacy szkic zamiast duplikatu. */
  insertStatement(s: Statement): Promise<{ statement: Statement; created: boolean }>;
  getStatement(id: string): Promise<Statement | undefined>;
  /** Atomowa zmiana statusu: undefined gdy aktualny status nie jest w `from`. */
  transition(id: string, from: readonly StatementStatus[], patch: Partial<Pick<Statement, 'status' | 'decidedBy' | 'decidedAt' | 'publishedAt'>>): Promise<Statement | undefined>;
  listStatements(status?: StatementStatus): Promise<Statement[]>;
  insertMention(m: Mention): Promise<{ mention: Mention; created: boolean }>;
  countNegativeSince(sinceIso: string): Promise<number>;
}

export class InMemoryPrStore implements PrStore {
  readonly statements = new Map<string, Statement>();
  readonly mentions = new Map<string, Mention>();

  async insertStatement(s: Statement): Promise<{ statement: Statement; created: boolean }> {
    const dup = [...this.statements.values()].find((x) => x.kind === s.kind && x.title === s.title && x.status !== 'rejected');
    if (dup) return { statement: dup, created: false };
    this.statements.set(s.id, s);
    return { statement: s, created: true };
  }
  async getStatement(id: string): Promise<Statement | undefined> {
    return this.statements.get(id);
  }
  async transition(id: string, from: readonly StatementStatus[], patch: Partial<Pick<Statement, 'status' | 'decidedBy' | 'decidedAt' | 'publishedAt'>>): Promise<Statement | undefined> {
    const cur = this.statements.get(id);
    if (!cur || !from.includes(cur.status)) return undefined;
    const next = { ...cur, ...patch };
    this.statements.set(id, next);
    return next;
  }
  async listStatements(status?: StatementStatus): Promise<Statement[]> {
    return [...this.statements.values()].filter((s) => !status || s.status === status);
  }
  async insertMention(m: Mention): Promise<{ mention: Mention; created: boolean }> {
    const dup = [...this.mentions.values()].find((x) => x.externalId === m.externalId);
    if (dup) return { mention: dup, created: false };
    this.mentions.set(m.id, m);
    return { mention: m, created: true };
  }
  async countNegativeSince(sinceIso: string): Promise<number> {
    return [...this.mentions.values()].filter((m) => m.sentiment === 'negative' && Date.parse(m.seenAt) >= Date.parse(sinceIso)).length;
  }
}

export class PgPrStore implements PrStore {
  constructor(private readonly db: Queryable) {}

  async insertStatement(s: Statement): Promise<{ statement: Statement; created: boolean }> {
    const row = await insertRow<Statement>(this.db, 'pr_statements', s);
    if (row) return { statement: row, created: true };
    const ex = await selectOne<Statement>(this.db, "SELECT * FROM pr_statements WHERE kind = $1 AND title = $2 AND status <> 'rejected'", [s.kind, s.title]);
    return { statement: ex ?? s, created: false };
  }
  getStatement(id: string): Promise<Statement | undefined> {
    return selectOne<Statement>(this.db, 'SELECT * FROM pr_statements WHERE id = $1', [id]);
  }
  transition(id: string, from: readonly StatementStatus[], patch: Partial<Pick<Statement, 'status' | 'decidedBy' | 'decidedAt' | 'publishedAt'>>): Promise<Statement | undefined> {
    return updateRow<Statement>(this.db, 'pr_statements', id, patch, { column: 'status', values: from });
  }
  listStatements(status?: StatementStatus): Promise<Statement[]> {
    return status ? selectAll<Statement>(this.db, 'SELECT * FROM pr_statements WHERE status = $1 ORDER BY created_at', [status]) : selectAll<Statement>(this.db, 'SELECT * FROM pr_statements ORDER BY created_at');
  }
  async insertMention(m: Mention): Promise<{ mention: Mention; created: boolean }> {
    const row = await insertRow<Mention>(this.db, 'pr_media_mentions', m);
    if (row) return { mention: row, created: true };
    const ex = await selectOne<Mention>(this.db, 'SELECT * FROM pr_media_mentions WHERE external_id = $1', [m.externalId]);
    return { mention: ex ?? m, created: false };
  }
  async countNegativeSince(sinceIso: string): Promise<number> {
    const r = (await this.db.query("SELECT count(*)::int AS n FROM pr_media_mentions WHERE sentiment = 'negative' AND seen_at >= $1", [sinceIso])).rows[0];
    return Number(r?.['n'] ?? 0);
  }
}
