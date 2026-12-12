import type { AuditPool } from '../../src/audit/pool.js';

export interface FakeRow {
  seq: number;
  prev_hash: string;
  entry_hash: string;
  actor: string;
  actor_kind: string;
  action: string;
  meta: Record<string, unknown>;
  pii_ref: string | null;
  payload_hash: string;
  ts: Date;
}

// Pamięciowa atrapa puli Postgresa: rozpoznaje zapytania audytu po fragmencie SQL.
export class FakePool implements AuditPool {
  rows: FakeRow[] = [];
  head = { last_hash: '0'.repeat(64), seq: 0 };
  inserts: unknown[][] = [];
  anchors: Array<{
    id: number; chain_head_hash: string; seq: number; anchored_at: string; store: string; proof: Buffer | null; status: string;
  }> = [];
  private tail: Promise<void> = Promise.resolve();

  async query(text: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    if (text.includes('FROM audit_head')) return { rows: [{ ...this.head }] };
    if (text.includes('INSERT INTO audit_anchors')) {
      const [chain_head_hash, seq, anchored_at, store, status] = params as [string, number, string, string, string];
      if (this.anchors.some((a) => a.store === store && a.seq === Number(seq))) return { rows: [] };
      const id = this.anchors.length + 1;
      this.anchors.push({ id, chain_head_hash, seq: Number(seq), anchored_at, store, proof: null, status });
      return { rows: [{ id }] };
    }
    if (text.includes('UPDATE audit_anchors')) {
      const a = this.anchors.find((x) => x.id === Number(params[0]));
      if (a) {
        a.status = 'confirmed';
        a.proof = params[1] as Buffer;
      }
      return { rows: [] };
    }
    if (text.includes('FROM audit_anchors')) {
      if (text.includes('max(anchored_at)')) {
        const at = this.anchors.filter((a) => a.store === params[0]).map((a) => a.anchored_at).sort().pop() ?? null;
        return { rows: [{ at }] };
      }
      return { rows: this.anchors.filter((a) => a.store === 'ots' && a.status === 'pending').map((a) => ({ id: a.id, chain_head_hash: a.chain_head_hash })) };
    }
    if (text.includes('FROM audit_log WHERE seq = $1')) {
      const r = this.rows.find((x) => x.seq === Number(params[0]));
      return { rows: r ? [{ seq: r.seq, entry_hash: r.entry_hash }] : [] };
    }
    if (text.includes('FROM audit_log')) {
      const after = Number(params[0]);
      const limit = Number(params[1]);
      return { rows: this.rows.filter((r) => r.seq > after).sort((a, b) => a.seq - b.seq).slice(0, limit) };
    }
    throw new Error(`FakePool: nieznane zapytanie ${text}`);
  }

  async connect(): Promise<{
    query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
    release(): void;
  }> {
    let release!: () => void;
    const prev = this.tail;
    this.tail = new Promise<void>((r) => (release = r));
    await prev; // symulacja FOR UPDATE: jedna transakcja naraz
    const staged: FakeRow[] = [];
    let stagedHead: typeof this.head | undefined;
    return {
      query: async (text: string, params: unknown[] = []) => {
        if (text.startsWith('BEGIN')) return { rows: [] };
        if (text.startsWith('ROLLBACK')) return { rows: [] };
        if (text.startsWith('COMMIT')) {
          this.rows.push(...staged);
          if (stagedHead) this.head = stagedHead;
          return { rows: [] };
        }
        if (text.includes('FROM audit_head')) return { rows: [{ ...this.head }] };
        if (text.includes('INSERT INTO audit_log')) {
          this.inserts.push(params);
          const [seq, prev_hash, entry_hash, actor, actor_kind, action, meta, pii_ref, payload_hash, ts] = params as [
            number, string, string, string, string, string, string, string | null, string, string,
          ];
          staged.push({
            seq: Number(seq), prev_hash, entry_hash, actor, actor_kind, action,
            meta: JSON.parse(meta) as Record<string, unknown>, pii_ref, payload_hash, ts: new Date(ts),
          });
          return { rows: [] };
        }
        if (text.includes('UPDATE audit_head')) {
          stagedHead = { last_hash: params[0] as string, seq: Number(params[1]) };
          return { rows: [] };
        }
        throw new Error(`FakePool: nieznane zapytanie ${text}`);
      },
      release: () => release(),
    };
  }
}
