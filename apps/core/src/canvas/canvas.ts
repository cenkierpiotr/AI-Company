// M4-T07: Shared Canvas. Wspolna edycja czlowiek-agent z blokowaniem optymistycznym (version);
// konflikt = 409 z diffem pol, blokada miekka z TTL (423). Port pamieci; tabela canvas_documents
// (id, version, locked_by, lock_expires_at, content_ref) dojdzie z migracja po zwolnieniu rezerwacji.

export interface CanvasClock {
  now(): Date;
}

export interface CanvasDoc {
  id: string;
  version: number;
  fields: Record<string, string>;
  lockedBy: string | null;
  lockExpiresAt: Date | null;
}

export interface FieldDiff {
  field: string;
  current: string | undefined;
  attempted: string;
}

export class CanvasConflictError extends Error {
  readonly status = 409;
  constructor(
    readonly currentVersion: number,
    readonly diff: FieldDiff[],
  ) {
    super(`Konflikt wersji: aktualna ${currentVersion}`);
    this.name = 'CanvasConflictError';
  }
}

export class CanvasLockedError extends Error {
  readonly status = 423;
  constructor(readonly lockedBy: string) {
    super(`Dokument zablokowany przez ${lockedBy}`);
    this.name = 'CanvasLockedError';
  }
}

export interface EditInput {
  baseVersion: number;
  editor: string;
  fields: Record<string, string>;
}

export class InMemoryCanvasStore {
  private readonly docs = new Map<string, CanvasDoc>();
  constructor(
    private readonly clock: CanvasClock,
    private readonly lockTtlMs = 120_000,
  ) {}

  create(id: string, fields: Record<string, string>): CanvasDoc {
    if (this.docs.has(id)) throw new Error(`Dokument ${id} juz istnieje`);
    const doc: CanvasDoc = { id, version: 1, fields: { ...fields }, lockedBy: null, lockExpiresAt: null };
    this.docs.set(id, doc);
    return this.snapshot(doc);
  }

  get(id: string): CanvasDoc {
    return this.snapshot(this.must(id));
  }

  acquireLock(id: string, editor: string): CanvasDoc {
    const doc = this.must(id);
    this.assertNotLockedByOther(doc, editor);
    doc.lockedBy = editor;
    doc.lockExpiresAt = new Date(this.clock.now().getTime() + this.lockTtlMs);
    return this.snapshot(doc);
  }

  releaseLock(id: string, editor: string): void {
    const doc = this.must(id);
    this.assertNotLockedByOther(doc, editor);
    doc.lockedBy = null;
    doc.lockExpiresAt = null;
  }

  edit(id: string, input: EditInput): CanvasDoc {
    const doc = this.must(id);
    this.assertNotLockedByOther(doc, input.editor);
    if (input.baseVersion !== doc.version) {
      const diff: FieldDiff[] = Object.entries(input.fields)
        .filter(([k, v]) => doc.fields[k] !== v)
        .map(([field, attempted]) => ({ field, current: doc.fields[field], attempted }));
      throw new CanvasConflictError(doc.version, diff);
    }
    doc.fields = { ...doc.fields, ...input.fields };
    doc.version += 1;
    return this.snapshot(doc);
  }

  private assertNotLockedByOther(doc: CanvasDoc, editor: string): void {
    if (doc.lockedBy && doc.lockedBy !== editor && doc.lockExpiresAt && doc.lockExpiresAt.getTime() > this.clock.now().getTime()) {
      throw new CanvasLockedError(doc.lockedBy);
    }
  }

  private must(id: string): CanvasDoc {
    const d = this.docs.get(id);
    if (!d) throw new Error(`Brak dokumentu ${id}`);
    return d;
  }

  private snapshot(d: CanvasDoc): CanvasDoc {
    return { ...d, fields: { ...d.fields } };
  }
}
