import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { getProfile, PROCESS_DEPARTMENT } from './catalog.js';
import type { OrgSeedPort } from './seed-port.js';
import type { ProfilesStore } from './store.js';
import {
  CORE_DEPARTMENTS,
  DEPARTMENT_CODES,
  PROFILE_APPLY_INTENT,
  PROFILES_AGENT_ID,
  SIGNER_ROLES,
  type CompanyProfileState,
  type DepartmentCode,
  type DepartmentRow,
  type ExternalSigner,
  type ProfileId,
  type SignerRole,
} from './types.js';
import { refHash } from '../audit/meta.js';

export type ProfilesErrorCode = 'NOT_FOUND' | 'INVALID' | 'FORBIDDEN' | 'CONFLICT';
export class ProfilesError extends Error {
  constructor(
    readonly code: ProfilesErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ProfilesError';
  }
}

export interface ProfilesActor {
  kind: 'human' | 'agent' | 'system';
  id: string;
}

export interface ProfilesServiceDeps {
  clock: Clock;
  store: ProfilesStore;
  org: OrgSeedPort;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

export interface SeedResult {
  positions: number;
  processes: number;
  raci: number;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** Profil firmy, rejestr dzialow, seed stanowisk i RACI oraz zewnetrzni podpisujacy trybu jednoosobowego. Zmiany tylko przez czlowieka. */
export class ProfilesService {
  private readonly id: () => string;
  constructor(private readonly d: ProfilesServiceDeps) {
    this.id = d.newId ?? randomUUID;
  }

  private nowIso(): string {
    return this.d.clock.now().toISOString();
  }

  private async audit(actor: ProfilesActor, action: string, meta: Record<string, unknown>): Promise<void> {
    await this.d.audit.append({ actor, action, meta });
  }

  private requireHuman(actor: ProfilesActor, what: string): void {
    if (actor.kind !== 'human') throw new ProfilesError('FORBIDDEN', `${what}: wymagana decyzja czlowieka.`);
  }

  private validate(profile: string, soloMode: boolean): ProfileId {
    const def = getProfile(profile);
    if (!def) throw new ProfilesError('INVALID', 'Nieznany profil firmy.');
    if (soloMode && def.id !== 'micro') throw new ProfilesError('INVALID', 'Tryb jednoosobowy dotyczy tylko profilu mikro.');
    return def.id;
  }

  /** Propozycja zmiany profilu (agent lub czlowiek): tylko pozycja w inboxie, bez zmiany stanu. */
  async proposeProfile(input: { profile: string; soloMode?: boolean }, actor: ProfilesActor): Promise<{ intentId: string }> {
    const soloMode = input.soloMode === true;
    const profile = this.validate(input.profile, soloMode);
    const intentId = this.id();
    await this.d.inbox.enqueue({
      intentId,
      agentId: actor.kind === 'agent' ? actor.id : PROFILES_AGENT_ID,
      type: PROFILE_APPLY_INTENT,
      requiresContentPreview: true,
      payload: { profile, solo_mode: soloMode },
      taint: 'internal',
    });
    await this.audit(actor, 'profiles.apply.proposed', { profile, solo_mode: soloMode, intent_id: intentId });
    return { intentId };
  }

  /** Zastosowanie profilu: tylko czlowiek. Ustawia rejestr dzialow wg profilu i zasila org (idempotentnie). */
  async applyProfile(input: { profile: string; soloMode?: boolean }, actor: ProfilesActor): Promise<{ state: CompanyProfileState; seeded: SeedResult }> {
    this.requireHuman(actor, 'Zmiana profilu firmy');
    const soloMode = input.soloMode === true;
    const profile = this.validate(input.profile, soloMode);
    const def = getProfile(profile);
    if (!def) throw new ProfilesError('INVALID', 'Nieznany profil firmy.');
    const now = this.nowIso();
    const state: CompanyProfileState = { profile, soloMode, updatedAt: now, updatedBy: actor.id };
    await this.d.store.saveProfile(state);

    const current = new Map((await this.d.store.listDepartments()).map((r) => [r.code, r]));
    for (const code of DEPARTMENT_CODES) {
      const enabled = def.departments.includes(code);
      const prev = current.get(code);
      // Reczne wlaczenie dzialu spoza profilu zostaje (nie wylaczamy tego, co czlowiek wlaczyl wprost).
      const keep = prev?.enabled === true && !enabled;
      await this.d.store.saveDepartment({ code, enabled: enabled || keep, core: CORE_DEPARTMENTS.includes(code), updatedAt: now, updatedBy: actor.id });
    }

    const seeded: SeedResult = { positions: 0, processes: 0, raci: 0 };
    for (const p of def.positions) {
      await this.d.store.recordSeed('position', p.code, now);
      if (await this.d.org.upsertPosition(p)) seeded.positions += 1;
    }
    for (const [process, department] of Object.entries(PROCESS_DEPARTMENT)) {
      if (!def.departments.includes(department)) continue;
      await this.d.store.recordSeed('process', process, now);
      if (await this.d.org.upsertProcess({ code: process, name: process, department })) seeded.processes += 1;
    }
    for (const r of def.raci) {
      await this.d.store.recordSeed('raci', `${r.process}|${r.positionCode}|${r.role}`, now);
      if (await this.d.org.upsertRaci(r)) seeded.raci += 1;
    }
    await this.audit(actor, 'profiles.applied', { profile, solo_mode: soloMode, ...seeded });
    return { state, seeded };
  }

  async getState(): Promise<{ profile: CompanyProfileState | undefined; departments: DepartmentRow[] }> {
    return { profile: await this.d.store.getProfile(), departments: await this.d.store.listDepartments() };
  }

  /** Dzialy do pokazania w UI web; bez ustawionego profilu zwraca tylko dzialy rdzeniowe (fail closed). */
  async visibleDepartments(): Promise<DepartmentCode[]> {
    const rows = await this.d.store.listDepartments();
    if (rows.length === 0) return [...CORE_DEPARTMENTS];
    return rows.filter((r) => r.enabled || r.core).map((r) => r.code);
  }

  async isDepartmentEnabled(code: DepartmentCode): Promise<boolean> {
    return (await this.visibleDepartments()).includes(code);
  }

  /** Reczne wlaczenie/wylaczenie dzialu. Dzialow rdzeniowych nie wylaczysz. */
  async setDepartment(code: string, enabled: boolean, actor: ProfilesActor): Promise<DepartmentRow> {
    this.requireHuman(actor, 'Zmiana rejestru dzialow');
    if (!(DEPARTMENT_CODES as readonly string[]).includes(code)) throw new ProfilesError('INVALID', 'Nieznany dzial.');
    const dept = code as DepartmentCode;
    const core = CORE_DEPARTMENTS.includes(dept);
    if (core && !enabled) throw new ProfilesError('CONFLICT', 'Dzialu rdzeniowego nie mozna wylaczyc.');
    const row: DepartmentRow = { code: dept, enabled: enabled || core, core, updatedAt: this.nowIso(), updatedBy: actor.id };
    await this.d.store.saveDepartment(row);
    await this.audit(actor, 'profiles.department.set', { department: dept, enabled: row.enabled });
    return row;
  }

  /** Zewnetrzny drugi podpis (tryb jednoosobowy): ksiegowy, pelnomocnik lub osoba zaufana. Dodaje tylko czlowiek. */
  async addExternalSigner(input: { personRef: string; role: string }, actor: ProfilesActor): Promise<{ signer: ExternalSigner; created: boolean }> {
    this.requireHuman(actor, 'Dodanie zewnetrznego podpisujacego');
    if (!UUID_RE.test(input.personRef)) throw new ProfilesError('INVALID', 'personRef musi byc odnosnikiem uuid do pii_vault.');
    if (!(SIGNER_ROLES as readonly string[]).includes(input.role)) throw new ProfilesError('INVALID', 'Nieznana rola podpisujacego.');
    if (input.personRef === actor.id) throw new ProfilesError('FORBIDDEN', 'Wlasciciel nie moze byc swoim zewnetrznym podpisujacym.');
    const res = await this.d.store.insertSigner({ personRef: input.personRef, role: input.role as SignerRole, addedAt: this.nowIso(), addedBy: actor.id, revokedAt: null });
    if (res.created) await this.audit(actor, 'profiles.signer.added', { ref_hash: refHash(input.personRef), role: input.role });
    return res;
  }

  async revokeExternalSigner(personRef: string, actor: ProfilesActor): Promise<boolean> {
    this.requireHuman(actor, 'Odwolanie zewnetrznego podpisujacego');
    const ok = await this.d.store.revokeSigner(personRef, this.nowIso());
    if (ok) await this.audit(actor, 'profiles.signer.revoked', { ref_hash: refHash(personRef) });
    return ok;
  }

  /** Aktywni zewnetrzni podpisujacy (zbior odnosnikow) do uzycia w policy/solo-mode. */
  async activeSignerRefs(): Promise<Set<string>> {
    return new Set((await this.d.store.listSigners()).filter((s) => s.revokedAt === null).map((s) => s.personRef));
  }

  async isSoloMode(): Promise<boolean> {
    return (await this.d.store.getProfile())?.soloMode === true;
  }
}
