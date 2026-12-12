import { randomUUID } from 'node:crypto';
import type { AuditClient, AuditPool } from '../../src/audit/pool.js';

// Pamieciowa atrapa puli Postgresa dla PgCanvasStore, PgEvalCorrectionStore i PgPromptChangeGate (bez Dockera).
// Odwzorowuje warunki WHERE z zapytan (wersja, blokada, TTL) oraz CHECK-i migracji 0125; zgodnosc z prawdziwym
// Postgresem pilnuje canvas-eval.int.test.ts.

interface CanvasRow {
  id: string;
  version: number;
  locked_by: string | null;
  lock_expires_at: Date | null;
  content_ref: string;
}
interface CorrRow {
  id: string;
  entity: string;
  before_hash: string;
  after_hash: string;
  reason_code: string;
  usable_for_eval: boolean;
}
interface ChangeRow {
  id: string;
  prompt_id: string;
  new_hash: string;
  proposed_by: string;
  status: 'proposed' | 'active';
  regression_passed: boolean | null;
  approved_by: string | null;
  activated_at: Date | null;
}

const HEX64 = /^[0-9a-f]{64}$/;
const REASONS = ['tone', 'facts', 'compliance', 'length', 'personalization', 'other'];

export class FakeCanvasPool implements AuditPool {
  readonly docs = new Map<string, CanvasRow>();
  readonly corrections: CorrRow[] = [];
  readonly changes = new Map<string, ChangeRow>();
  // Hook do symulacji wyscigu: wywolywany tuz przed UPDATE edycji.
  beforeEditUpdate: (() => void) | null = null;

  async connect(): Promise<AuditClient> {
    return { query: (t, p) => this.query(t, p), release: () => undefined };
  }

  async query(text: string, params: unknown[] = []): Promise<{ rows: unknown[] }> {
    if (text.includes('INSERT INTO canvas_documents')) {
      const [id, ref] = params as [string, string];
      if (this.docs.has(id)) return { rows: [] };
      const row: CanvasRow = { id, version: 1, locked_by: null, lock_expires_at: null, content_ref: ref };
      this.docs.set(id, row);
      return { rows: [{ ...row }] };
    }
    if (text.includes('SELECT id, version, locked_by')) {
      const r = this.docs.get(String(params[0]));
      return { rows: r ? [{ ...r }] : [] };
    }
    if (text.includes('UPDATE canvas_documents SET locked_by = $2')) {
      const [id, editor, now, expires] = params as [string, string, Date, Date];
      const r = this.docs.get(id);
      if (!r || !this.lockFree(r, editor, now)) return { rows: [] };
      r.locked_by = editor;
      r.lock_expires_at = expires;
      return { rows: [{ ...r }] };
    }
    if (text.includes('UPDATE canvas_documents SET locked_by = NULL')) {
      const [id, editor, now] = params as [string, string, Date];
      const r = this.docs.get(id);
      if (!r || !this.lockFree(r, editor, now)) return { rows: [] };
      r.locked_by = null;
      r.lock_expires_at = null;
      return { rows: [{ ...r }] };
    }
    if (text.includes('UPDATE canvas_documents SET version = version + 1')) {
      this.beforeEditUpdate?.();
      const [id, base, ref, now, editor] = params as [string, number, string, Date, string];
      const r = this.docs.get(id);
      if (!r || r.version !== base || !this.lockFree(r, editor, now)) return { rows: [] };
      r.version += 1;
      r.content_ref = ref;
      return { rows: [{ ...r }] };
    }
    if (text.includes('INSERT INTO eval_corrections')) {
      const [entity, before, after, reason, usable] = params as [string, string, string, string, boolean];
      if (!HEX64.test(before) || !HEX64.test(after) || before === after || !REASONS.includes(reason)) {
        throw new Error('FakeCanvasPool: naruszenie CHECK eval_corrections');
      }
      const row: CorrRow = { id: randomUUID(), entity, before_hash: before, after_hash: after, reason_code: reason, usable_for_eval: usable };
      this.corrections.push(row);
      return { rows: [{ ...row }] };
    }
    if (text.includes('FROM eval_corrections')) {
      const onlyUsable = text.includes('WHERE usable_for_eval');
      return { rows: this.corrections.filter((c) => !onlyUsable || c.usable_for_eval).map((c) => ({ ...c })) };
    }
    if (text.includes('INSERT INTO prompt_changes')) {
      const [promptId, hash, by] = params as [string, string, string];
      if (!HEX64.test(hash)) throw new Error('FakeCanvasPool: naruszenie CHECK prompt_changes.new_hash');
      const row: ChangeRow = {
        id: randomUUID(), prompt_id: promptId, new_hash: hash, proposed_by: by, status: 'proposed',
        regression_passed: null, approved_by: null, activated_at: null,
      };
      this.changes.set(row.id, row);
      return { rows: [{ ...row }] };
    }
    if (text.includes('SELECT id, prompt_id') && text.includes('WHERE id = $1')) {
      const r = this.changes.get(String(params[0]));
      return { rows: r ? [{ ...r }] : [] };
    }
    if (text.includes('UPDATE prompt_changes SET regression_passed')) {
      const r = this.changes.get(String(params[0]));
      if (r) r.regression_passed = Boolean(params[1]);
      return { rows: [] };
    }
    if (text.includes('UPDATE prompt_changes SET approved_by')) {
      const r = this.changes.get(String(params[0]));
      if (r) r.approved_by = String(params[1]);
      return { rows: [] };
    }
    if (text.includes("UPDATE prompt_changes SET status = 'active'")) {
      const r = this.changes.get(String(params[0]));
      if (!r) return { rows: [] };
      // CHECK prompt_changes_active_gate
      if (r.regression_passed !== true || r.approved_by === null) throw new Error('FakeCanvasPool: naruszenie CHECK prompt_changes_active_gate');
      r.status = 'active';
      r.activated_at = params[1] as Date;
      return { rows: [{ ...r }] };
    }
    if (text.includes('SELECT new_hash FROM prompt_changes')) {
      const active = [...this.changes.values()]
        .filter((c) => c.prompt_id === params[0] && c.status === 'active')
        .sort((a, b) => (b.activated_at?.getTime() ?? 0) - (a.activated_at?.getTime() ?? 0));
      return { rows: active.slice(0, 1).map((c) => ({ new_hash: c.new_hash })) };
    }
    throw new Error(`FakeCanvasPool: nieobslugiwane zapytanie: ${text.slice(0, 60)}`);
  }

  private lockFree(r: CanvasRow, editor: string, now: Date): boolean {
    return r.locked_by === null || r.locked_by === editor || (r.lock_expires_at !== null && r.lock_expires_at.getTime() <= now.getTime());
  }
}
