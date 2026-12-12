import type { AuditClient, AuditPool } from '../../src/audit/pool.js';

export interface Call {
  text: string;
  params: unknown[];
  tx: boolean;
}

// Atrapa puli: zapisuje zapytania (z oznaczeniem transakcji) i zwraca wiersze z handlera.
export class RecordingPool implements AuditPool {
  calls: Call[] = [];
  released = 0;
  failOn: string | null = null;
  constructor(private readonly handler: (text: string, params: unknown[]) => unknown[] = () => []) {}

  private run(text: string, params: unknown[], tx: boolean): { rows: unknown[] } {
    this.calls.push({ text, params, tx });
    if (this.failOn && text.includes(this.failOn)) throw new Error('boom');
    return { rows: this.handler(text, params) };
  }

  async query(text: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    return this.run(text, params, false);
  }

  async connect(): Promise<AuditClient> {
    return {
      query: async (text: string, params: unknown[] = []) => this.run(text, params, true),
      release: () => {
        this.released++;
      },
    };
  }

  texts(): string[] {
    return this.calls.map((c) => c.text.replace(/\s+/g, ' ').trim());
  }
}
