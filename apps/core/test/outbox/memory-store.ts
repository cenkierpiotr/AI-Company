import type { OutboxRow, OutboxStore, OutboxTx } from '../../src/outbox/store.js';

interface MemRow extends OutboxRow {
  createdAt: number;
  nextAttemptAt: number;
  publishedAt: number | null;
  deadAt: number | null;
  lastError: string | null;
}

// Pamięciowa atrapa magazynu outboxa: transakcja = migawka przywracana przy wyjątku (ROLLBACK).
export class MemoryOutboxStore implements OutboxStore {
  rows: MemRow[] = [];

  add(id: string, subject: string, envelope: Record<string, unknown>, createdAt = 0): void {
    this.rows.push({ id, subject, envelope, attempts: 0, createdAt, nextAttemptAt: 0, publishedAt: null, deadAt: null, lastError: null });
  }

  get(id: string): MemRow {
    const r = this.rows.find((x) => x.id === id);
    if (!r) throw new Error(`brak wiersza ${id}`);
    return r;
  }

  async withBatch<T>(now: Date, limit: number, fn: (rows: OutboxRow[], tx: OutboxTx) => Promise<T>): Promise<T> {
    const snapshot = this.rows.map((r) => ({ ...r }));
    const due = this.rows
      .filter((r) => r.publishedAt === null && r.deadAt === null && r.nextAttemptAt <= now.getTime())
      .sort((a, b) => a.createdAt - b.createdAt)
      .slice(0, limit)
      .map((r) => ({ id: r.id, subject: r.subject, envelope: r.envelope, attempts: r.attempts }));
    const tx: OutboxTx = {
      markPublished: async (id, at) => {
        this.get(id).publishedAt = at.getTime();
      },
      markFailed: async (id, attempts, nextAttemptAt, errorName) => {
        const r = this.get(id);
        r.attempts = attempts;
        r.nextAttemptAt = nextAttemptAt.getTime();
        r.lastError = errorName;
      },
      markDead: async (id, attempts, at, errorName) => {
        const r = this.get(id);
        r.attempts = attempts;
        r.deadAt = at.getTime();
        r.lastError = errorName;
      },
    };
    try {
      return await fn(due, tx);
    } catch (e) {
      this.rows = snapshot;
      throw e;
    }
  }
}
