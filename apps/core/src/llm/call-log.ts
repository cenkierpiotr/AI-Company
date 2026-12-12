import type { LlmProviderName } from './types.js';

export interface LlmCallRow {
  agentId: string;
  provider: LlmProviderName;
  model: string;
  tokensIn: number;
  tokensOut: number;
  costMinor: number;
  latencyMs: number;
  taint: string;
  status: 'ok' | 'fallback' | 'error' | 'blocked_gate' | 'budget_exceeded';
  createdAt?: Date;
}

export interface LlmCallLog {
  append(row: LlmCallRow): Promise<void>;
}

export class InMemoryLlmCallLog implements LlmCallLog {
  readonly rows: LlmCallRow[] = [];
  async append(row: LlmCallRow): Promise<void> {
    this.rows.push(row);
  }
}

/** Zapis do tabeli llm_calls (migracja 0013_llm.sql). */
export interface Queryable {
  query(text: string, params?: unknown[]): Promise<unknown>;
}

export class PgLlmCallLog implements LlmCallLog {
  constructor(private readonly db: Queryable) {}

  async append(row: LlmCallRow): Promise<void> {
    await this.db.query(
      `INSERT INTO llm_calls (agent_id, model, provider, tokens_in, tokens_out, cost_minor, latency_ms, taint, status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [row.agentId, row.model, row.provider, row.tokensIn, row.tokensOut, row.costMinor, row.latencyMs, row.taint, row.status],
    );
  }
}
