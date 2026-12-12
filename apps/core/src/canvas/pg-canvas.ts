import { randomUUID } from 'node:crypto';
import type { AuditPool } from '../audit/pool.js';
import { CanvasConflictError, CanvasLockedError } from './canvas.js';
import type { CanvasClock, CanvasDoc, EditInput, FieldDiff } from './canvas.js';

// M4-T07: trwaly magazyn Shared Canvas (tabela canvas_documents, migracja 0125).
// Tresc pol NIE trafia do kolumn tekstowych: leży w pii_vault, a tabela trzyma tylko content_ref (uuid).
// Wersjonowanie optymistyczne: UPDATE ... WHERE version = baseVersion; przegrany wyscig wraca jako 409 z diffem.

export interface CanvasContentPort {
  put(fields: Record<string, string>): Promise<string>;
  get(ref: string): Promise<Record<string, string>>;
}

export class InMemoryCanvasContent implements CanvasContentPort {
  private readonly data = new Map<string, Record<string, string>>();

  async put(fields: Record<string, string>): Promise<string> {
    const ref = randomUUID();
    this.data.set(ref, { ...fields });
    return ref;
  }

  async get(ref: string): Promise<Record<string, string>> {
    const v = this.data.get(ref);
    if (!v) throw new Error('Brak tresci w vaultcie.');
    return { ...v };
  }
}

const COLS = 'id, version, locked_by, lock_expires_at, content_ref';

const Q_INSERT = `INSERT INTO canvas_documents (id, content_ref, created_at, updated_at) VALUES ($1, $2, $3, $3)
   ON CONFLICT (id) DO NOTHING RETURNING ${COLS}`;
const Q_SELECT = `SELECT ${COLS} FROM canvas_documents WHERE id = $1`;
// Blokada wolna, nasza albo wygasla (lock_expires_at <= teraz).
const Q_LOCK = `UPDATE canvas_documents SET locked_by = $2, lock_expires_at = $4
   WHERE id = $1 AND (locked_by IS NULL OR locked_by = $2 OR lock_expires_at <= $3) RETURNING ${COLS}`;
const Q_UNLOCK = `UPDATE canvas_documents SET locked_by = NULL, lock_expires_at = NULL
   WHERE id = $1 AND (locked_by IS NULL OR locked_by = $2 OR lock_expires_at <= $3) RETURNING ${COLS}`;
const Q_EDIT = `UPDATE canvas_documents SET version = version + 1, content_ref = $3, updated_at = $4
   WHERE id = $1 AND version = $2 AND (locked_by IS NULL OR locked_by = $5 OR lock_expires_at <= $4) RETURNING ${COLS}`;

interface Row {
  id: string;
  version: number;
  lockedBy: string | null;
  lockExpiresAt: Date | null;
  contentRef: string;
}

function fromRow(r: Record<string, unknown>): Row {
  return {
    id: String(r['id']),
    version: Number(r['version']),
    lockedBy: r['locked_by'] === null || r['locked_by'] === undefined ? null : String(r['locked_by']),
    lockExpiresAt: r['lock_expires_at'] ? new Date(r['lock_expires_at'] as string | Date) : null,
    contentRef: String(r['content_ref']),
  };
}

export class PgCanvasStore {
  constructor(
    private readonly pool: AuditPool,
    private readonly content: CanvasContentPort,
    private readonly clock: CanvasClock,
    private readonly lockTtlMs = 120_000,
  ) {}

  async create(id: string, fields: Record<string, string>): Promise<CanvasDoc> {
    const ref = await this.content.put(fields);
    const { rows } = await this.pool.query(Q_INSERT, [id, ref, this.clock.now()]);
    if (rows.length === 0) throw new Error(`Dokument ${id} juz istnieje`);
    return this.toDoc(fromRow(rows[0] as Record<string, unknown>), fields);
  }

  async get(id: string): Promise<CanvasDoc> {
    return this.hydrate(await this.must(id));
  }

  async acquireLock(id: string, editor: string): Promise<CanvasDoc> {
    const now = this.clock.now();
    const { rows } = await this.pool.query(Q_LOCK, [id, editor, now, new Date(now.getTime() + this.lockTtlMs)]);
    if (rows.length === 0) throw await this.whyRejected(id, editor);
    return this.hydrate(fromRow(rows[0] as Record<string, unknown>));
  }

  async releaseLock(id: string, editor: string): Promise<void> {
    const { rows } = await this.pool.query(Q_UNLOCK, [id, editor, this.clock.now()]);
    if (rows.length === 0) throw await this.whyRejected(id, editor);
  }

  async edit(id: string, input: EditInput): Promise<CanvasDoc> {
    const cur = await this.must(id);
    this.assertNotLockedByOther(cur, input.editor);
    if (input.baseVersion !== cur.version) throw await this.conflict(cur, input.fields);
    const merged = { ...(await this.content.get(cur.contentRef)), ...input.fields };
    const ref = await this.content.put(merged);
    const { rows } = await this.pool.query(Q_EDIT, [id, input.baseVersion, ref, this.clock.now(), input.editor]);
    if (rows.length === 0) {
      // Przegrany wyscig: ktos zmienil wersje lub zalozyl blokade miedzy odczytem a zapisem.
      const now = await this.must(id);
      this.assertNotLockedByOther(now, input.editor);
      throw await this.conflict(now, input.fields);
    }
    return this.toDoc(fromRow(rows[0] as Record<string, unknown>), merged);
  }

  private async whyRejected(id: string, editor: string): Promise<Error> {
    const cur = await this.must(id);
    this.assertNotLockedByOther(cur, editor);
    return new Error(`Nie mozna zmienic blokady dokumentu ${id}`);
  }

  private async conflict(cur: Row, attempted: Record<string, string>): Promise<CanvasConflictError> {
    const current = await this.content.get(cur.contentRef);
    const diff: FieldDiff[] = Object.entries(attempted)
      .filter(([k, v]) => current[k] !== v)
      .map(([field, value]) => ({ field, current: current[field], attempted: value }));
    return new CanvasConflictError(cur.version, diff);
  }

  private assertNotLockedByOther(r: Row, editor: string): void {
    if (r.lockedBy && r.lockedBy !== editor && r.lockExpiresAt && r.lockExpiresAt.getTime() > this.clock.now().getTime()) {
      throw new CanvasLockedError(r.lockedBy);
    }
  }

  private async must(id: string): Promise<Row> {
    const { rows } = await this.pool.query(Q_SELECT, [id]);
    if (rows.length === 0) throw new Error(`Brak dokumentu ${id}`);
    return fromRow(rows[0] as Record<string, unknown>);
  }

  private async hydrate(r: Row): Promise<CanvasDoc> {
    return this.toDoc(r, await this.content.get(r.contentRef));
  }

  private toDoc(r: Row, fields: Record<string, string>): CanvasDoc {
    return { id: r.id, version: r.version, fields: { ...fields }, lockedBy: r.lockedBy, lockExpiresAt: r.lockExpiresAt };
  }
}
