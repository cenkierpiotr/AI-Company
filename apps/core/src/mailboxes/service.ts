import { createError, type ActionableError, type AuditSink } from '@acos/contracts';
import type { PermissionSource } from '../teams/routes.js';
import {
  MAILBOX_CODE_RE,
  atLeast,
  capAccess,
  inheritedAccess,
  maxAccess,
  type MailboxAccess,
  type MailboxKind,
  type MailboxRow,
  type PersonRef,
} from './model.js';
import type { MailboxStore } from './store.js';

export type Result<T> = { ok: true; value: T } | { ok: false; error: ActionableError };
type FailCode = 'VALIDATION_FAILED' | 'NOT_FOUND' | 'CONFLICT' | 'FORBIDDEN';

const fail = (code: FailCode, message: string, cid: string, field?: string): { ok: false; error: ActionableError } => ({
  ok: false,
  error: createError({ code, message, correlation_id: cid, ...(field ? { field_errors: [{ field, message }] } : {}) }),
});

export interface Actor {
  id: string;
  /** Admin z trasy API pomija sprawdzenie poziomu manage w skrzynce. */
  bypassManage?: boolean;
}

// Skrzynki grupowe i funkcyjne. Dostep = jawne czlonkostwo lub dziedziczenie z roli (funkcyjna),
// z sufitem: zarchiwizowana = read, agent nigdy manage. Zmiany audytowane (subject_id/target_id).
export class MailboxService {
  constructor(private readonly deps: { store: MailboxStore; audit: AuditSink; permissions?: PermissionSource }) {}

  async create(input: { code: string; name: string; kind: MailboxKind; positionId?: string | null }, actor: Actor, cid: string): Promise<Result<MailboxRow>> {
    if (!MAILBOX_CODE_RE.test(input.code)) return fail('VALIDATION_FAILED', 'Kod skrzynki: 3-64 znaki a-z, 0-9, kropka, minus, podkreslenie.', cid, 'code');
    const name = input.name.trim();
    if (name.length < 1 || name.length > 120) return fail('VALIDATION_FAILED', 'Nazwa skrzynki: 1-120 znakow.', cid, 'name');
    const positionId = input.positionId ?? null;
    if (input.kind === 'functional' && !positionId) return fail('VALIDATION_FAILED', 'Skrzynka funkcyjna wymaga stanowiska.', cid, 'position_id');
    if (input.kind === 'group' && positionId) return fail('VALIDATION_FAILED', 'Skrzynka grupowa nie ma stanowiska.', cid, 'position_id');
    const r = await this.deps.store.create({ code: input.code, name, kind: input.kind, positionId, createdBy: actor.id });
    if (r === 'duplicate_code') return fail('CONFLICT', 'Skrzynka o tym kodzie juz istnieje.', cid, 'code');
    await this.deps.audit.append({ actor: { kind: 'human', id: actor.id }, action: 'mailbox.created', meta: { subject_id: r.id, kind: r.kind } });
    return { ok: true, value: r };
  }

  /** Efektywny poziom dostepu osoby do skrzynki (null = brak). */
  async accessOf(mailbox: MailboxRow, person: PersonRef): Promise<MailboxAccess | null> {
    const explicit = (await this.deps.store.members(mailbox.id)).find((m) => m.personId === person.id)?.access ?? null;
    const perms = this.deps.permissions ? await this.deps.permissions.of(person.id) : { permissions: [] };
    return capAccess(maxAccess(explicit, inheritedAccess(mailbox, person, perms)), mailbox, person.kind);
  }

  async canAccess(mailboxId: string, personId: string, need: MailboxAccess): Promise<boolean> {
    const mb = await this.deps.store.get(mailboxId);
    const person = await this.deps.store.person(personId);
    if (!mb || !person) return false;
    return atLeast(await this.accessOf(mb, person), need);
  }

  async assign(mailboxId: string, personId: string, access: MailboxAccess, actor: Actor, cid: string): Promise<Result<{ created: boolean }>> {
    const mb = await this.deps.store.get(mailboxId);
    if (!mb) return fail('NOT_FOUND', 'Nie ma takiej skrzynki.', cid);
    if (!actor.bypassManage && !(await this.canAccess(mailboxId, actor.id, 'manage'))) {
      return fail('FORBIDDEN', 'Przypisanie do skrzynki wymaga poziomu manage.', cid);
    }
    const r = await this.deps.store.setMember(mailboxId, personId, access, actor.id);
    if (r === 'unknown_person') return fail('NOT_FOUND', 'Nie ma takiej osoby.', cid, 'person_id');
    if (r === 'unknown_mailbox') return fail('NOT_FOUND', 'Nie ma takiej skrzynki.', cid);
    if (r === 'archived') return fail('CONFLICT', 'Skrzynka jest zarchiwizowana: nowe przypisania sa zablokowane.', cid);
    if (r === 'agent_cannot_manage') return fail('VALIDATION_FAILED', 'Agent nie moze zarzadzac skrzynka (maks. write).', cid, 'access');
    await this.deps.audit.append({
      actor: { kind: 'human', id: actor.id },
      action: 'mailbox.member_set',
      meta: { subject_id: mailboxId, target_id: personId, kind: access },
    });
    return { ok: true, value: { created: r === 'added' } };
  }

  async unassign(mailboxId: string, personId: string, actor: Actor, cid: string): Promise<Result<true>> {
    const mb = await this.deps.store.get(mailboxId);
    if (!mb) return fail('NOT_FOUND', 'Nie ma takiej skrzynki.', cid);
    if (!actor.bypassManage && !(await this.canAccess(mailboxId, actor.id, 'manage'))) {
      return fail('FORBIDDEN', 'Zmiana czlonkostwa wymaga poziomu manage.', cid);
    }
    if (!(await this.deps.store.removeMember(mailboxId, personId))) return fail('NOT_FOUND', 'Nie ma takiego czlonka skrzynki.', cid);
    await this.deps.audit.append({ actor: { kind: 'human', id: actor.id }, action: 'mailbox.member_removed', meta: { subject_id: mailboxId, target_id: personId } });
    return { ok: true, value: true };
  }

  async archive(mailboxId: string, actor: Actor, cid: string): Promise<Result<MailboxRow>> {
    const r = await this.deps.store.archive(mailboxId);
    if (!r) return fail('NOT_FOUND', 'Nie ma takiej skrzynki.', cid);
    await this.deps.audit.append({ actor: { kind: 'human', id: actor.id }, action: 'mailbox.archived', meta: { subject_id: mailboxId } });
    return { ok: true, value: r };
  }

  /** Odbiorcy skrzynki (jawni czlonkowie + osoby na stanowisku funkcyjnej), bez duplikatow. Zarchiwizowana: brak. */
  async recipients(mailboxId: string): Promise<Array<{ kind: 'human' | 'agent'; id: string; access: MailboxAccess }>> {
    const mb = await this.deps.store.get(mailboxId);
    if (!mb || mb.status === 'archived') return [];
    const out = new Map<string, { kind: 'human' | 'agent'; id: string; access: MailboxAccess }>();
    const people: PersonRef[] = [];
    for (const m of await this.deps.store.members(mailboxId)) {
      const p = await this.deps.store.person(m.personId);
      if (p) people.push(p);
    }
    if (mb.kind === 'functional' && mb.positionId) people.push(...(await this.deps.store.peopleAtPosition(mb.positionId)));
    for (const p of people) {
      const access = await this.accessOf(mb, p);
      if (access) out.set(p.id, { kind: p.kind, id: p.id, access });
    }
    return [...out.values()];
  }

  /** Skrzynki widoczne dla osoby wg regul dostepu (baza pod ksiazke adresowa T04). */
  async visibleTo(personId: string): Promise<MailboxRow[]> {
    const person = await this.deps.store.person(personId);
    if (!person) return [];
    const out: MailboxRow[] = [];
    for (const mb of await this.deps.store.list()) if (await this.accessOf(mb, person)) out.push(mb);
    return out;
  }
}
