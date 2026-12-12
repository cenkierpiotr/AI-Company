import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { Queryable } from '../safety/counter-store.js';

// M2-T04: matryca zastepstw. Delegacja przenosi prawo zatwierdzania miedzy ludzmi w oknie czasu.
// Nigdy nie przenosi limitow kwotowych (patrz effectiveApprovalLimit) i nigdy nie trafia do agenta.

export type DelegationScope = 'all' | 'critical' | 'attention' | 'routine';
export type DelegationReason = 'vacation' | 'sick_leave' | 'business_trip' | 'other';

export const MAX_DELEGATION_CHAIN = 2;
const SCOPES: readonly string[] = ['all', 'critical', 'attention', 'routine'];
const REASONS: readonly string[] = ['vacation', 'sick_leave', 'business_trip', 'other'];

export interface Delegation {
  id: string;
  fromPersonId: string;
  toPersonId: string;
  scope: DelegationScope;
  validFrom: Date;
  validTo: Date; // wylacznie: w chwili validTo delegacja juz nie dziala
  reasonCode: DelegationReason;
  reasonRef: string | null; // opcjonalny opis tylko przez pii_vault
  createdBy: string;
  revokedAt: Date | null;
}

export type NewDelegation = Omit<Delegation, 'id' | 'revokedAt' | 'reasonRef'> & { reasonRef?: string | null };

export interface DelegationStore {
  insert(d: Delegation): Promise<void>;
  revoke(id: string, at: Date): Promise<Delegation | null>;
  // Wszystkie nieodwolane, ktorych okno nie skonczylo sie przed `now` (takze przyszle: do kontroli lancucha).
  listLive(now: Date): Promise<Delegation[]>;
}

export interface DelegationDirectory {
  kindOf(personId: string): Promise<'human' | 'agent' | null>;
  // Rola konta uzytkownika osoby (admin/approver/viewer/...); null gdy brak konta.
  roleOf(personId: string): Promise<string | null>;
}

export interface ApproverGrant {
  personId: string;
  depth: number; // 0 = sam wlasciciel
  via: string[]; // identyfikatory delegacji po kolei
}

export interface DelegationGrant {
  fromPersonId: string;
  delegationIds: string[];
}

export type CreateResult = { ok: true; delegation: Delegation } | { ok: false; error: ActionableError };

export const isActive = (d: Delegation, now: Date): boolean =>
  d.revokedAt === null && d.validFrom.getTime() <= now.getTime() && now.getTime() < d.validTo.getTime();

// Zakres delegacji pokrywa zadana strefe: 'all' pokrywa wszystko, inaczej strefy musza byc rowne.
function scopeCovers(d: Delegation, zone: DelegationScope): boolean {
  return d.scope === 'all' || d.scope === zone;
}

const overlaps = (a: Delegation, b: { validFrom: Date; validTo: Date }): boolean =>
  a.validFrom.getTime() < b.validTo.getTime() && b.validFrom.getTime() < a.validTo.getTime();

// Najdluzszy lancuch (liczba krawedzi) przechodzacy przez nowa krawedz, liczony na delegacjach nakladajacych sie w czasie.
function longestChainThrough(live: Delegation[], cand: { fromPersonId: string; toPersonId: string; validFrom: Date; validTo: Date }): number {
  const rel = live.filter((d) => overlaps(d, cand));
  const down = (p: string, seen: Set<string>): number => {
    let best = 0;
    for (const d of rel) if (d.fromPersonId === p && !seen.has(d.toPersonId)) best = Math.max(best, 1 + down(d.toPersonId, new Set(seen).add(d.toPersonId)));
    return best;
  };
  const up = (p: string, seen: Set<string>): number => {
    let best = 0;
    for (const d of rel) if (d.toPersonId === p && !seen.has(d.fromPersonId)) best = Math.max(best, 1 + up(d.fromPersonId, new Set(seen).add(d.fromPersonId)));
    return best;
  };
  return up(cand.fromPersonId, new Set([cand.fromPersonId])) + 1 + down(cand.toPersonId, new Set([cand.toPersonId]));
}

function createsCycle(live: Delegation[], cand: { fromPersonId: string; toPersonId: string; validFrom: Date; validTo: Date }): boolean {
  const rel = live.filter((d) => overlaps(d, cand));
  const seen = new Set<string>();
  const stack = [cand.toPersonId];
  while (stack.length > 0) {
    const p = stack.pop() as string;
    if (p === cand.fromPersonId) return true;
    if (seen.has(p)) continue;
    seen.add(p);
    for (const d of rel) if (d.fromPersonId === p) stack.push(d.toPersonId);
  }
  return false;
}

// Efektywny limit kwotowy przy dzialaniu z delegacji: nigdy wiekszy niz wlasny limit zastepcy
// ani limit delegujacego. null = bez limitu.
export function effectiveApprovalLimit(ownLimit: number | null, delegatorLimit: number | null): number | null {
  if (ownLimit === null) return delegatorLimit;
  if (delegatorLimit === null) return ownLimit;
  return Math.min(ownLimit, delegatorLimit);
}

export interface DelegationServiceDeps {
  store: DelegationStore;
  directory: DelegationDirectory;
  clock: Clock;
  audit: AuditSink;
}

const fail = (field: string, message: string): CreateResult => ({
  ok: false,
  error: createError({
    code: 'VALIDATION_FAILED',
    message: 'Delegacja jest niepoprawna.',
    correlation_id: randomUUID(),
    field_errors: [{ field, message }],
  }),
});

export class DelegationService {
  constructor(private readonly deps: DelegationServiceDeps) {}

  async create(input: NewDelegation): Promise<CreateResult> {
    const { directory, store, audit } = this.deps;
    if (input.fromPersonId === input.toPersonId) return fail('to_person_id', 'Nie mozna delegowac na siebie.');
    if (!SCOPES.includes(input.scope)) return fail('scope', `Dozwolone zakresy: ${SCOPES.join(', ')}.`);
    if (!REASONS.includes(input.reasonCode)) return fail('reason_code', `Dozwolone powody: ${REASONS.join(', ')}.`);
    if (!(input.validTo.getTime() > input.validFrom.getTime())) return fail('valid_to', 'Koniec okna musi byc pozniej niz poczatek.');
    const fromKind = await directory.kindOf(input.fromPersonId);
    if (fromKind !== 'human') return fail('from_person_id', 'Delegowac moze tylko znany czlowiek.');
    const toKind = await directory.kindOf(input.toPersonId);
    if (toKind === null) return fail('to_person_id', 'Nieznana osoba.');
    if (toKind !== 'human') return fail('to_person_id', 'Uprawnien zatwierdzania nie mozna delegowac na agenta.');

    const live = await store.listLive(this.deps.clock.now());
    if (createsCycle(live, input)) return fail('to_person_id', 'Delegacja tworzy cykl zastepstw.');
    if (longestChainThrough(live, input) > MAX_DELEGATION_CHAIN) {
      return fail('to_person_id', `Lancuch zastepstw moze miec najwyzej ${MAX_DELEGATION_CHAIN} ogniwa.`);
    }

    const delegation: Delegation = { ...input, id: randomUUID(), reasonRef: input.reasonRef ?? null, revokedAt: null };
    await store.insert(delegation);
    await audit.append({
      actor: { kind: 'human', id: input.createdBy },
      action: 'delegation.created',
      meta: { action_id: delegation.id, subject_id: input.fromPersonId, target_id: input.toPersonId, scope: input.scope, reason_code: input.reasonCode },
    });
    return { ok: true, delegation };
  }

  // Nieodwolane delegacje, ktorych okno sie nie skonczylo (aktywne i przyszle), do widoku admina.
  async listLive(): Promise<Delegation[]> {
    return this.deps.store.listLive(this.deps.clock.now());
  }

  async revoke(id: string, actorId: string): Promise<Delegation | null> {
    const d = await this.deps.store.revoke(id, this.deps.clock.now());
    if (d) {
      await this.deps.audit.append({
        actor: { kind: 'human', id: actorId },
        action: 'delegation.revoked',
        meta: { action_id: d.id, subject_id: d.fromPersonId, target_id: d.toPersonId },
      });
    }
    return d;
  }

  // Kto moze zatwierdzac w imieniu `person` w chwili `now` (z zegara instancji): sam wlasciciel i zastepcy (do 2 ogniw).
  async effectiveApprovers(person: string, zone: DelegationScope = 'all'): Promise<ApproverGrant[]> {
    const now = this.deps.clock.now();
    const active = (await this.deps.store.listLive(now)).filter((d) => isActive(d, now) && scopeCovers(d, zone));
    const out: ApproverGrant[] = [{ personId: person, depth: 0, via: [] }];
    const seen = new Set([person]);
    let frontier = out.slice();
    for (let depth = 1; depth <= MAX_DELEGATION_CHAIN; depth++) {
      const next: ApproverGrant[] = [];
      for (const g of frontier) {
        for (const d of active) {
          if (d.fromPersonId !== g.personId || seen.has(d.toPersonId)) continue;
          seen.add(d.toPersonId);
          next.push({ personId: d.toPersonId, depth, via: [...g.via, d.id] });
        }
      }
      out.push(...next);
      frontier = next;
    }
    return out;
  }

  // Czy `actor` ma przez delegacje prawo zatwierdzania w strefie `zone`: szuka delegujacego z rola admin/approver.
  async resolveForActor(actor: string, zone: DelegationScope): Promise<DelegationGrant | null> {
    const now = this.deps.clock.now();
    const active = (await this.deps.store.listLive(now)).filter((d) => isActive(d, now) && scopeCovers(d, zone));
    // Wstecz po lancuchu: kto (do 2 ogniw) deleguje na actora.
    let frontier: { person: string; via: string[] }[] = [{ person: actor, via: [] }];
    const seen = new Set([actor]);
    for (let depth = 1; depth <= MAX_DELEGATION_CHAIN; depth++) {
      const next: { person: string; via: string[] }[] = [];
      for (const f of frontier) {
        for (const d of active) {
          if (d.toPersonId !== f.person || seen.has(d.fromPersonId)) continue;
          seen.add(d.fromPersonId);
          const via = [d.id, ...f.via];
          const role = await this.deps.directory.roleOf(d.fromPersonId);
          if (role === 'admin' || role === 'approver') return { fromPersonId: d.fromPersonId, delegationIds: via };
          next.push({ person: d.fromPersonId, via });
        }
      }
      frontier = next;
    }
    return null;
  }
}

export class InMemoryDelegationStore implements DelegationStore {
  private rows: Delegation[] = [];

  async insert(d: Delegation): Promise<void> {
    this.rows.push({ ...d });
  }

  async revoke(id: string, at: Date): Promise<Delegation | null> {
    const r = this.rows.find((x) => x.id === id && x.revokedAt === null);
    if (!r) return null;
    r.revokedAt = at;
    return { ...r };
  }

  async listLive(now: Date): Promise<Delegation[]> {
    return this.rows.filter((d) => d.revokedAt === null && d.validTo.getTime() > now.getTime()).map((d) => ({ ...d }));
  }
}

const COLS = 'id, from_person_id, to_person_id, scope, valid_from, valid_to, reason_code, reason_ref, created_by, revoked_at';

function fromRow(r: Record<string, unknown>): Delegation {
  return {
    id: String(r['id']),
    fromPersonId: String(r['from_person_id']),
    toPersonId: String(r['to_person_id']),
    scope: r['scope'] as DelegationScope,
    validFrom: new Date(r['valid_from'] as string | Date),
    validTo: new Date(r['valid_to'] as string | Date),
    reasonCode: r['reason_code'] as DelegationReason,
    reasonRef: r['reason_ref'] === null || r['reason_ref'] === undefined ? null : String(r['reason_ref']),
    createdBy: String(r['created_by']),
    revokedAt: r['revoked_at'] ? new Date(r['revoked_at'] as string | Date) : null,
  };
}

export class PgDelegationStore implements DelegationStore {
  constructor(private readonly db: Queryable) {}

  async insert(d: Delegation): Promise<void> {
    await this.db.query(
      `INSERT INTO delegations (id, from_person_id, to_person_id, scope, valid_from, valid_to, reason_code, reason_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [d.id, d.fromPersonId, d.toPersonId, d.scope, d.validFrom, d.validTo, d.reasonCode, d.reasonRef, d.createdBy],
    );
  }

  async revoke(id: string, at: Date): Promise<Delegation | null> {
    const r = await this.db.query(`UPDATE delegations SET revoked_at = $2 WHERE id = $1 AND revoked_at IS NULL RETURNING ${COLS}`, [id, at]);
    const row = r.rows[0];
    return row ? fromRow(row) : null;
  }

  async listLive(now: Date): Promise<Delegation[]> {
    const r = await this.db.query(`SELECT ${COLS} FROM delegations WHERE revoked_at IS NULL AND valid_to > $1`, [now]);
    return r.rows.map(fromRow);
  }
}
