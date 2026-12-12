import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import { DomainError, requireHuman, type Actor } from './errors.js';
import { insertRow, selectAll, selectOne, updateRow } from './pg-rows.js';

// W53: wspolny przeplyw szkic -> zgloszenie -> decyzja czlowieka -> wykonanie. Agent nigdy nie decyduje ani nie wykonuje.
export type FlowStatus = 'draft' | 'pending_approval' | 'approved' | 'rejected' | 'done';

export interface FlowItem {
  id: string;
  status: FlowStatus;
  draftedBy: string;
  decidedBy: string | null;
  createdAt: string;
  decidedAt: string | null;
  doneAt: string | null;
}
export type FlowPatch = Partial<Pick<FlowItem, 'status' | 'decidedBy' | 'decidedAt' | 'doneAt'>>;

export interface FlowStore<T extends FlowItem> {
  /** Idempotentnie po kluczu naturalnym (poza odrzuconymi). */
  insert(item: T): Promise<{ item: T; created: boolean }>;
  get(id: string): Promise<T | undefined>;
  transition(id: string, from: readonly FlowStatus[], patch: FlowPatch): Promise<T | undefined>;
  list(status?: FlowStatus): Promise<T[]>;
}

export class InMemoryFlowStore<T extends FlowItem> implements FlowStore<T> {
  readonly items = new Map<string, T>();
  constructor(private readonly sameKey: (a: T, b: T) => boolean) {}
  async insert(item: T): Promise<{ item: T; created: boolean }> {
    const dup = [...this.items.values()].find((x) => x.status !== 'rejected' && this.sameKey(x, item));
    if (dup) return { item: dup, created: false };
    this.items.set(item.id, item);
    return { item, created: true };
  }
  async get(id: string): Promise<T | undefined> {
    return this.items.get(id);
  }
  async transition(id: string, from: readonly FlowStatus[], patch: FlowPatch): Promise<T | undefined> {
    const cur = this.items.get(id);
    if (!cur || !from.includes(cur.status)) return undefined;
    const next = { ...cur, ...patch };
    this.items.set(id, next);
    return next;
  }
  async list(status?: FlowStatus): Promise<T[]> {
    return [...this.items.values()].filter((x) => !status || x.status === status);
  }
}

const snake = (k: string): string => k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

export class PgFlowStore<T extends FlowItem> implements FlowStore<T> {
  /** `table` i `keyCols` pochodza wylacznie z kodu. */
  constructor(
    private readonly db: Queryable,
    private readonly table: string,
    private readonly keyCols: readonly (keyof T & string)[],
  ) {}
  async insert(item: T): Promise<{ item: T; created: boolean }> {
    const row = await insertRow<T>(this.db, this.table, item);
    if (row) return { item: row, created: true };
    const where = this.keyCols.map((c, i) => `${snake(c)} = $${i + 1}`).join(' AND ');
    const ex = await selectOne<T>(this.db, `SELECT * FROM ${this.table} WHERE ${where} AND status <> 'rejected'`, this.keyCols.map((c) => item[c]));
    return { item: ex ?? item, created: false };
  }
  get(id: string): Promise<T | undefined> {
    return selectOne<T>(this.db, `SELECT * FROM ${this.table} WHERE id = $1`, [id]);
  }
  transition(id: string, from: readonly FlowStatus[], patch: FlowPatch): Promise<T | undefined> {
    return updateRow<T>(this.db, this.table, id, patch, { column: 'status', values: from });
  }
  list(status?: FlowStatus): Promise<T[]> {
    return status ? selectAll<T>(this.db, `SELECT * FROM ${this.table} WHERE status = $1 ORDER BY created_at`, [status]) : selectAll<T>(this.db, `SELECT * FROM ${this.table} ORDER BY created_at`);
  }
}

export interface ApprovalFlowOpts<T extends FlowItem> {
  clock: Clock;
  store: FlowStore<T>;
  inbox: InboxSink;
  audit: AuditSink;
  /** np. intentSubject('ir', 'publish'). */
  intentType: string;
  /** Prefiks audytu, np. "ir.announcement". */
  auditPrefix: string;
  /** Agent modulu jako nadawca pozycji inboxu, gdy zgloszenia dokonuje czlowiek lub system. */
  moduleAgentId: string;
  /** Tresc podgladu dla zatwierdzajacego (bez danych osobowych). */
  preview(item: T): Record<string, unknown>;
  /** Etykieta w komunikatach bledow, np. "Komunikat". */
  noun: string;
  newId?: () => string;
}

export class ApprovalFlow<T extends FlowItem> {
  readonly newId: () => string;
  constructor(private readonly o: ApprovalFlowOpts<T>) {
    this.newId = o.newId ?? randomUUID;
  }
  nowIso(): string {
    return this.o.clock.now().toISOString();
  }
  async audit(actor: Actor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.o.audit.append({ actor, action: `${this.o.auditPrefix}.${action}`, meta });
  }
  async must(id: string): Promise<T> {
    const s = await this.o.store.get(id);
    if (!s) throw new DomainError('NOT_FOUND', `${this.o.noun}: nie znaleziono.`);
    return s;
  }
  /** Nowy szkic (status draft); duplikat klucza zwraca istniejacy wpis. */
  async create(item: T, actor: Actor): Promise<{ item: T; created: boolean }> {
    const res = await this.o.store.insert(item);
    if (res.created) await this.audit(actor, 'drafted', { id: res.item.id });
    return res;
  }
  async submit(id: string, actor: Actor): Promise<{ intentId: string }> {
    const s = await this.must(id);
    const moved = await this.o.store.transition(s.id, ['draft'], { status: 'pending_approval' });
    if (!moved) throw new DomainError('CONFLICT', `${this.o.noun}: nie jest szkicem (juz zgloszony lub zamkniety).`);
    const intentId = this.newId();
    await this.o.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : this.o.moduleAgentId,
      type: this.o.intentType,
      requiresContentPreview: true,
      payload: { id: s.id, ...this.o.preview(s) },
      taint: 'internal',
    });
    await this.audit(actor, 'submitted', { id: s.id, intent_id: intentId });
    return { intentId };
  }
  /** Decyzja czlowieka innego niz autor szkicu. */
  async decide(id: string, approve: boolean, actor: Actor): Promise<T> {
    requireHuman(actor, `${this.o.noun}: decyzja`);
    const s = await this.must(id);
    if (s.draftedBy === actor.id) throw new DomainError('FORBIDDEN', 'Autor szkicu nie moze go zatwierdzic.');
    const next = await this.o.store.transition(s.id, ['pending_approval'], { status: approve ? 'approved' : 'rejected', decidedBy: actor.id, decidedAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', `${this.o.noun}: nie oczekuje na decyzje.`);
    await this.audit(actor, approve ? 'approved' : 'rejected', { id: s.id });
    return next;
  }
  /** Odnotowanie wykonania (po zatwierdzeniu): tylko czlowiek. */
  async markDone(id: string, actor: Actor): Promise<T> {
    requireHuman(actor, `${this.o.noun}: wykonanie`);
    const s = await this.must(id);
    const next = await this.o.store.transition(s.id, ['approved'], { status: 'done', doneAt: this.nowIso() });
    if (!next) throw new DomainError('CONFLICT', `${this.o.noun}: wymaga wczesniejszego zatwierdzenia.`);
    await this.audit(actor, 'done', { id: s.id });
    return next;
  }
  list(status?: FlowStatus): Promise<T[]> {
    return this.o.store.list(status);
  }
}
