import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, textIn, type Actor } from '../w53-common/errors.js';
import type { GroupStore } from './store.js';
import { ENTITY_CODE_RE, GROUP_AGENT_ID, GROUP_SETTLE_INTENT, type EntityNode, type GroupEntity, type Settlement } from './types.js';

export interface GroupServiceDeps {
  clock: Clock;
  store: GroupStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * Grupa kapitalowa: rejestr spolek (struktura bez cykli) oraz SZKICE rozliczen wewnatrzgrupowych.
 * Zatwierdza wylacznie czlowiek inny niz autor; modul niczego nie ksieguje.
 */
export class GroupService {
  private readonly flow: ApprovalFlow<Settlement>;
  private readonly id: () => string;
  constructor(private readonly d: GroupServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<Settlement>({
      clock: d.clock,
      store: d.store.settlements,
      inbox: d.inbox,
      audit: d.audit,
      intentType: GROUP_SETTLE_INTENT,
      auditPrefix: 'group.settlement',
      moduleAgentId: GROUP_AGENT_ID,
      noun: 'Rozliczenie',
      preview: (s) => ({ from: s.fromCode, to: s.toCode, doc_ref: s.docRef, description: s.description }),
      newId: this.id,
    });
  }

  /** Dodanie spolki; kod idempotentny, spolka nadrzedna (kod) musi juz istniec, udzial 0-100. */
  async addEntity(input: { code: string; name: string; parentCode?: string; ownershipPct: number }, actor: Actor): Promise<{ entity: GroupEntity; created: boolean }> {
    const code = input.code.trim();
    if (!ENTITY_CODE_RE.test(code)) throw new DomainError('INVALID', 'Kod spolki: 2-20 znakow A-Z, 0-9, myslnik.');
    if (!Number.isInteger(input.ownershipPct) || input.ownershipPct < 0 || input.ownershipPct > 100) throw new DomainError('INVALID', 'Udzial: calkowita liczba 0-100.');
    let parentId: string | null = null;
    if (input.parentCode !== undefined) {
      if (input.parentCode === code) throw new DomainError('INVALID', 'Spolka nie moze byc swoja spolka nadrzedna.');
      const p = await this.d.store.getEntityByCode(input.parentCode);
      if (!p) throw new DomainError('NOT_FOUND', 'Nie znaleziono spolki nadrzednej.');
      parentId = p.id;
    }
    const res = await this.d.store.insertEntity({ id: this.id(), code, name: textIn(input.name, 1, 200, 'Nazwa'), parentId, ownershipPct: input.ownershipPct, status: 'active', createdAt: this.flow.nowIso() });
    if (res.created) await this.flow.audit(actor, 'entity.added', { entity_id: res.entity.id, code });
    return res;
  }

  /** Drzewo grupy (korzenie = spolki bez nadrzednej); tylko odczyt. */
  async tree(): Promise<EntityNode[]> {
    const all = await this.d.store.listEntities();
    const nodes = new Map<string, EntityNode>(all.map((e) => [e.id, { entity: e, children: [] }]));
    const roots: EntityNode[] = [];
    for (const n of nodes.values()) {
      const parent = n.entity.parentId ? nodes.get(n.entity.parentId) : undefined;
      (parent ? parent.children : roots).push(n);
    }
    return roots;
  }

  /** Szkic rozliczenia miedzy dwiema istniejacymi, roznymi spolkami; duplikat (od, do, dokument) zwraca istniejacy. */
  async draftSettlement(input: { fromCode: string; toCode: string; docRef: string; description: string }, actor: Actor): Promise<{ settlement: Settlement; created: boolean }> {
    if (input.fromCode === input.toCode) throw new DomainError('INVALID', 'Rozliczenie wymaga dwoch roznych spolek.');
    for (const c of [input.fromCode, input.toCode]) if (!(await this.d.store.getEntityByCode(c))) throw new DomainError('NOT_FOUND', `Nie znaleziono spolki ${c}.`);
    const res = await this.flow.create(
      { id: this.id(), fromCode: input.fromCode, toCode: input.toCode, docRef: textIn(input.docRef, 1, 100, 'Dokument'), description: textIn(input.description, 1, 1000, 'Opis'), status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { settlement: res.item, created: res.created };
  }
  submitForApproval(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decide(id: string, approve: boolean, actor: Actor): Promise<Settlement> {
    return this.flow.decide(id, approve, actor);
  }
  /** Odnotowanie rozliczenia po zatwierdzeniu (realizacja poza modulem). */
  markSettled(id: string, actor: Actor): Promise<Settlement> {
    return this.flow.markDone(id, actor);
  }
  listSettlements(status?: Settlement['status']): Promise<Settlement[]> {
    return this.flow.list(status);
  }
}
