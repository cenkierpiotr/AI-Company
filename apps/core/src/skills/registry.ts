import {
  compareSemver,
  createError,
  isMajorBump,
  parseSkillManifest,
  type ActionableError,
  type Clock,
  type Semver,
  type SkillManifest,
  type SkillRiskClass,
  type SkillStatus,
} from '@acos/contracts';
import { createHash, randomUUID } from 'node:crypto';

import type { ToolAccess, ToolAccessSource } from '../mcp/pruning.js';
import { EMPTY_ACCESS, toolAccessFromManifests } from '../mcp/pruning.js';
import type { ManifestSource } from '../policy/autonomy.js';
import type { Queryable } from '../safety/counter-store.js';

// M1-T06: rejestr skilli (paczki semver z testami, review S5).
// Zasady egzekwowane tutaj (każda fail closed):
//  - paczka bez testów (*.eval.ts) nie przechodzi instalacji;
//  - podbicie MAJOR wymaga zgody na migrację bazy (nowe pola, których stara wersja nie zna);
//  - skill po review_by odmawia działania (kontrola czasu w isReviewCurrent);
//  - zmiana treści bez zmiany wersji jest wykrywana po hashu sha256.

export type SkillTaint = 'trusted' | 'internal' | 'untrusted';
export type SkillCiStatus = 'pending' | 'green' | 'red';

/** Paczka skilla z systemu plików (dostarcza loader w agent-worker). */
export interface SkillPackage {
  manifest: SkillManifest;
  /** Cała treść paczki do hashowania (SKILL.md + schemas + evals), deterministycznie ułożona. */
  content: string;
  /** Czy paczka zawiera przynajmniej jeden plik *.eval.ts. */
  hasEvalTests: boolean;
  /** Referencja uruchomienia testów w CI (id pipeline) zapisywana jako tests_ref. */
  testsRef: string;
}

export interface SkillVersionRecord {
  skillId: string;
  semver: Semver;
  hash: string;
  legalBasis: string;
  reviewBy: Date;
  owner: string;
  maxTaint: SkillTaint;
  riskClass: SkillRiskClass;
  ciStatus: SkillCiStatus;
}

export interface SkillRecord {
  id: string;
  name: string;
  version: Semver;
  maxAutonomy: number;
  testsRef: string;
  status: SkillStatus;
}

export type InstallResult = { ok: true; skill: SkillRecord } | { ok: false; error: ActionableError };

export function sha256(content: string): string {
  return createHash('sha256').update(content).digest('hex');
}

const correlationId = (): string => `urn:uuid:${randomUUID()}`;

/** Czy przegląd prawny skilla wciąż obowiązuje (fail closed: brak danych = odmowa). */
export function isReviewCurrent(version: SkillVersionRecord | null, now: Date): boolean {
  if (!version) return false;
  return version.reviewBy.getTime() > now.getTime();
}

/**
 * Walidacja paczki przed instalacją. Zwraca błąd albo null (OK).
 * Sprawdza (po kolei): obecność testów, nowość wersji, zmianę treści bez zmiany wersji,
 * zgodę na podbicie MAJOR.
 */
export function validatePackage(
  pkg: SkillPackage,
  previous: SkillRecord | null,
  previousVersion: SkillVersionRecord | null,
  majorConsent: boolean,
): ActionableError | null {
  const m = pkg.manifest;
  if (!pkg.hasEvalTests) {
    return createError({
      code: 'VALIDATION_FAILED',
      message: `Paczka skilla ${m.name} nie zawiera testów (*.eval.ts); instalacja odrzucona.`,
      correlation_id: correlationId(),
      field_errors: [{ field: 'evals', message: 'Brak plików *.eval.ts w paczce.' }],
    });
  }
  if (previous && previousVersion) {
    const cmp = compareSemver(m.version, previousVersion.semver);
    // Zmiana treści bez zmiany wersji: identyczny semver, a hash treści się różni.
    // Sprawdzamy to przed ogólnym warunkiem "wersja nie nowsza", żeby komunikat
    // wskazywał realną przyczynę (modyfikacja paczki zamiast podbicia wersji).
    if (cmp === 0 && detectContentDrift(pkg, previousVersion)) {
      return createError({
        code: 'CONFLICT',
        message: `Treść paczki ${m.name} zmieniona bez podbicia wersji (hash się nie zgadza); podbij wersję.`,
        correlation_id: correlationId(),
      });
    }
    if (cmp <= 0) {
      return createError({
        code: 'CONFLICT',
        message: `Wersja ${m.version} skilla ${m.name} nie jest nowsza niż zainstalowana ${previousVersion.semver}.`,
        correlation_id: correlationId(),
      });
    }
    if (isMajorBump(previousVersion.semver, m.version) && !majorConsent) {
      return createError({
        code: 'VALIDATION_FAILED',
        message: `Podbicie MAJOR (${previousVersion.semver} -> ${m.version}) wymaga zgody na migrację bazy.`,
        correlation_id: correlationId(),
        field_errors: [{ field: 'major', message: 'MAJOR wymaga migracji danych; podaj zgodę na migrację.' }],
      });
    }
  }
  return null;
}

/** Wykrycie zmiany treści względem poprzednio zainstalowanej wersji (po hashu). */
export function detectContentDrift(pkg: SkillPackage, previousVersion: SkillVersionRecord): boolean {
  return sha256(pkg.content) !== previousVersion.hash;
}

export interface SkillRegistryStore {
  getSkillByName(name: string): Promise<SkillRecord | null>;
  getSkillById(id: string): Promise<SkillRecord | null>;
  /** Wersja o dokładnym semver albo null. */
  getVersion(skillId: string, semver: string): Promise<SkillVersionRecord | null>;
  /** Najnowsza zainstalowana wersja skilla (po semver) albo null. */
  latestVersion(skillId: string): Promise<SkillVersionRecord | null>;
  insertSkill(rec: SkillRecord, version: SkillVersionRecord, manifest: SkillManifest, installedBy: string | null): Promise<void>;
  updateSkillStatus(id: string, status: SkillStatus): Promise<void>;
  /** Aktualizuje status CI konkretnej wersji skilla (wynik pipeline skills-eval). */
  updateCiStatus(skillId: string, semver: string, ciStatus: SkillCiStatus): Promise<void>;
  /** Wszystkie wersje skilli przypisane do manifestu agenta (po agent_manifests.skill_version_ids). */
  agentSkillVersions(agentId: string): Promise<Array<{ skill: SkillRecord; version: SkillVersionRecord }>>;
  /** Manifest zainstalowanej wersji skilla (źródło tools/mcp_resources/mcp_prompts) albo null. */
  skillManifest(skillId: string, semver: string): Promise<SkillManifest | null>;
}

/** Rejestr w pamięci (testy jednostkowe i sandbox bez Postgresa). */
export class InMemorySkillRegistryStore implements SkillRegistryStore {
  readonly skills = new Map<string, SkillRecord>();
  readonly versions = new Map<string, SkillVersionRecord>();
  readonly manifests = new Map<string, SkillManifest>();
  /** Przypisania manifestów agentów (id manifestu -> id skillów), do symulacji skill_version_ids. */
  readonly agentSkills = new Map<string, string[]>();

  private key = (skillId: string, semver: string) => `${skillId}:${semver}`;

  async getSkillByName(name: string): Promise<SkillRecord | null> {
    return this.skills.get(name) ?? null;
  }

  async getSkillById(id: string): Promise<SkillRecord | null> {
    for (const s of this.skills.values()) if (s.id === id) return s;
    return null;
  }

  async getVersion(skillId: string, semver: string): Promise<SkillVersionRecord | null> {
    return this.versions.get(this.key(skillId, semver)) ?? null;
  }

  async latestVersion(skillId: string): Promise<SkillVersionRecord | null> {
    const all = [...this.versions.values()].filter((v) => v.skillId === skillId);
    return all.sort((a, b) => compareSemver(b.semver, a.semver))[0] ?? null;
  }

  async insertSkill(rec: SkillRecord, version: SkillVersionRecord, manifest: SkillManifest, installedBy: string | null): Promise<void> {
    void installedBy;
    const byName = this.skills.get(rec.name);
    // Nowa wersja istniejącego skilla: jeden rekord skilla, nowy wpis w wersjach.
    const id = byName ? byName.id : rec.id;
    const skillRec: SkillRecord = byName ? { ...byName, version: rec.version, maxAutonomy: rec.maxAutonomy, testsRef: rec.testsRef, status: 'draft' } : rec;
    this.skills.set(rec.name, skillRec);
    this.versions.set(this.key(id, version.semver), { ...version, skillId: id });
    this.manifests.set(this.key(id, version.semver), manifest);
  }

  async updateSkillStatus(id: string, status: SkillStatus): Promise<void> {
    for (const s of this.skills.values()) if (s.id === id) s.status = status;
  }

  async updateCiStatus(skillId: string, semver: string, ciStatus: SkillCiStatus): Promise<void> {
    const v = this.versions.get(this.key(skillId, semver));
    if (v) v.ciStatus = ciStatus;
  }

  async skillManifest(skillId: string, semver: string): Promise<SkillManifest | null> {
    return this.manifests.get(this.key(skillId, semver)) ?? null;
  }

  async agentSkillVersions(agentId: string): Promise<Array<{ skill: SkillRecord; version: SkillVersionRecord }>> {
    const out: Array<{ skill: SkillRecord; version: SkillVersionRecord }> = [];
    for (const skillId of this.agentSkills.get(agentId) ?? []) {
      const skill = await this.getSkillById(skillId);
      const version = await this.latestVersion(skillId);
      if (skill && version) out.push({ skill, version });
    }
    return out;
  }
}

export interface SkillRegistryDeps {
  /** Czy podbicie MAJOR dostało zgodę na migrację bazy (decyzja administratora). */
  majorMigrationConsent(skillName: string): Promise<boolean>;
  clock: Clock;
}

/**
 * Rejestr skilli. Implementuje ManifestSource z M1-T05: sufit autonomii agenta
 * to najwyższy max_autonomy spośród aktywnych skilli z aktualnym przeglądem
 * (retired/draft i wygasłe review_by są pomijane; brak skilli = null, czyli L1 w policy-engine).
 */
export class SkillRegistry implements ManifestSource, ToolAccessSource {
  constructor(
    private readonly store: SkillRegistryStore,
    private readonly deps: SkillRegistryDeps,
  ) {}

  /** Instalacja paczki: walidacja (testy, wersja, hash, MAJOR), zapis jako draft. */
  async install(pkg: SkillPackage, installedBy: string | null): Promise<InstallResult> {
    const m = pkg.manifest;
    const previous = await this.store.getSkillByName(m.name);
    const previousVersion = previous ? await this.store.latestVersion(previous.id) : null;

    // Idempotentna reinstalacja: identyczna wersja i identyczny hash treści.
    // Dopuszczalna tylko w statusie draft (aktywnego skilla nie cichą handluje się
    // ponowną instalacją bez podbicia wersji).
    if (
      previous &&
      previousVersion &&
      compareSemver(m.version, previousVersion.semver) === 0 &&
      !detectContentDrift(pkg, previousVersion)
    ) {
      if (previous.status === 'draft') return { ok: true, skill: previous };
      return {
        ok: false,
        error: createError({
          code: 'CONFLICT',
          message: `Wersja ${m.version} skilla ${m.name} jest już zainstalowana (status ${previous.status}); podbij wersję.`,
          correlation_id: correlationId(),
        }),
      };
    }

    const majorConsent = previous && previousVersion ? await this.deps.majorMigrationConsent(m.name) : true;
    const err = validatePackage(pkg, previous, previousVersion, majorConsent);
    if (err) return { ok: false, error: err };

    // Nowa wersja istniejącego skilla dziedziczy jego id (klucz obcy w skill_versions);
    // idempotentna reinstalacja wróciła wyżej, więc tutaj wersja jest zawsze nowsza.
    const id = previous ? previous.id : randomUUID();
    const rec: SkillRecord = {
      id,
      name: m.name,
      version: m.version,
      maxAutonomy: m.max_autonomy,
      testsRef: pkg.testsRef,
      status: 'draft',
    };
    const version: SkillVersionRecord = {
      skillId: id,
      semver: m.version,
      hash: sha256(pkg.content),
      legalBasis: m.legal_basis,
      // Przegląd ważny 180 dni od instalacji; potem fail closed do odnowienia.
      reviewBy: new Date(this.deps.clock.nowMs() + 180 * 24 * 3600 * 1000),
      owner: m.owner,
      maxTaint: m.max_taint,
      riskClass: m.risk_class,
      ciStatus: 'pending',
    };
    await this.store.insertSkill(rec, version, m, installedBy);
    return { ok: true, skill: rec };
  }

  /** Aktywacja: tylko przy zielonym CI i aktualnym przeglądzie. */
  async activate(skillName: string): Promise<InstallResult> {
    const skill = await this.store.getSkillByName(skillName);
    if (!skill) {
      return {
        ok: false,
        error: createError({ code: 'NOT_FOUND', message: `Skill ${skillName} nie jest zainstalowany.`, correlation_id: correlationId() }),
      };
    }
    const version = await this.store.latestVersion(skill.id);
    if (!version || version.ciStatus !== 'green') {
      return {
        ok: false,
        error: createError({
          code: 'VALIDATION_FAILED',
          message: `Aktywacja wymaga zielonego CI (skilla ${skillName}); zadanie CI skills-eval musi przejść.`,
          correlation_id: correlationId(),
        }),
      };
    }
    if (!isReviewCurrent(version, this.deps.clock.now())) {
      return {
        ok: false,
        error: createError({
          code: 'FORBIDDEN',
          message: `Przegląd skilla ${skillName} wygasł (review_by); odmawiam aktywacji, odnów przegląd.`,
          correlation_id: correlationId(),
        }),
      };
    }
    await this.store.updateSkillStatus(skill.id, 'active');
    return { ok: true, skill };
  }

  /**
   * ToolAccessSource z M2-T10: dostęp MCP agenta = suma manifestów jego aktywnych skilli z aktualnym
   * przeglądem. Odpytywane przy każdym żądaniu, więc zmiana karty działa bez restartu. Fail closed.
   */
  async access(agentId: string): Promise<ToolAccess> {
    const rows = await this.store.agentSkillVersions(agentId);
    const manifests: SkillManifest[] = [];
    for (const { skill, version } of rows) {
      if (skill.status !== 'active') continue;
      if (!isReviewCurrent(version, this.deps.clock.now())) continue;
      const m = await this.store.skillManifest(skill.id, version.semver);
      if (m) manifests.push(m);
    }
    return manifests.length ? toolAccessFromManifests(manifests) : EMPTY_ACCESS;
  }

  /** ManifestSource z M1-T05: najwyższy sufit spośród aktywnych skilli z aktualnym przeglądem. */
  async maxAutonomy(agentId: string): Promise<number | null> {
    const rows = await this.store.agentSkillVersions(agentId);
    let max: number | null = null;
    for (const { skill, version } of rows) {
      if (skill.status !== 'active') continue;
      if (!isReviewCurrent(version, this.deps.clock.now())) continue; // fail closed
      max = max === null ? skill.maxAutonomy : Math.max(max, skill.maxAutonomy);
    }
    return max;
  }
}

/** Store rejestru skilli na Postgresie (tabele skills + skill_versions z migracji 0015). */
export class PgSkillRegistryStore implements SkillRegistryStore {
  constructor(private readonly db: Queryable) {}

  private rowToSkill(r: Record<string, unknown>): SkillRecord {
    return {
      id: String(r['id']),
      name: String(r['name']),
      version: String(r['version']) as Semver,
      maxAutonomy: Number(r['max_autonomy']),
      testsRef: String(r['tests_ref']),
      status: r['status'] as SkillStatus,
    };
  }

  private rowToVersion(r: Record<string, unknown>): SkillVersionRecord {
    return {
      skillId: String(r['skill_id']),
      semver: String(r['semver']) as Semver,
      hash: String(r['hash']),
      legalBasis: String(r['legal_basis']),
      reviewBy: r['review_by'] as Date,
      owner: String(r['owner']),
      maxTaint: r['max_taint'] as SkillTaint,
      riskClass: r['risk_class'] as SkillRiskClass,
      ciStatus: r['ci_status'] as SkillCiStatus,
    };
  }

  private static SKILL_COLS = 'id, name, version, max_autonomy, tests_ref, status';
  private static VERSION_COLS = 'skill_id, semver, hash, legal_basis, review_by, owner, max_taint, risk_class, ci_status';

  async getSkillByName(name: string): Promise<SkillRecord | null> {
    const res = await this.db.query(`SELECT ${PgSkillRegistryStore.SKILL_COLS} FROM skills WHERE name = $1`, [name]);
    const r = res.rows[0];
    return r ? this.rowToSkill(r) : null;
  }

  async getSkillById(id: string): Promise<SkillRecord | null> {
    const res = await this.db.query(`SELECT ${PgSkillRegistryStore.SKILL_COLS} FROM skills WHERE id = $1`, [id]);
    const r = res.rows[0];
    return r ? this.rowToSkill(r) : null;
  }

  async getVersion(skillId: string, semver: string): Promise<SkillVersionRecord | null> {
    const res = await this.db.query(
      `SELECT ${PgSkillRegistryStore.VERSION_COLS} FROM skill_versions WHERE skill_id = $1 AND semver = $2`,
      [skillId, semver],
    );
    const r = res.rows[0];
    return r ? this.rowToVersion(r) : null;
  }

  async latestVersion(skillId: string): Promise<SkillVersionRecord | null> {
    // semver tekstowo nie sortuje się poprawnie przy MAJOR o różnej liczbie cyfr ('10.0.0' < '2.0.0'),
    // więc porównujemy po długości, potem leksykograficznie: pad nie jest potrzebny, bo X.Y.Z
    // porównanie po długości + leksykograficzne jest równoważne porównaniu numerycznemu trojek.
    const rows = [...(await this.listVersions(skillId)).rows] as Array<Record<string, unknown>>;
    if (rows.length === 0) return null;
    const best = rows.reduce((acc, r) => {
      const cur = String(r['semver']);
      return compareSemver(cur, String(acc['semver'])) > 0 ? r : acc;
    });
    return this.rowToVersion(best);
  }

  async listVersions(skillId: string): Promise<{ rows: Array<Record<string, unknown>> }> {
    return this.db.query(
      `SELECT ${PgSkillRegistryStore.VERSION_COLS} FROM skill_versions WHERE skill_id = $1`,
      [skillId],
    );
  }

  async insertSkill(
    rec: SkillRecord,
    version: SkillVersionRecord,
    manifest: SkillManifest,
    installedBy: string | null,
  ): Promise<void> {
    // Upsert po name: nowa wersja istniejącego skilla aktualizuje rekord nadrzędny,
    // zamiast łamać UNIQUE(name) kolejnym INSERT-em.
    await this.db.query(
      `INSERT INTO skills (id, name, version, manifest, max_autonomy, tests_ref, status, installed_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       ON CONFLICT (name) DO UPDATE SET
         version = EXCLUDED.version,
         manifest = EXCLUDED.manifest,
         max_autonomy = EXCLUDED.max_autonomy,
         tests_ref = EXCLUDED.tests_ref`,
      [rec.id, rec.name, rec.version, JSON.stringify(manifest), rec.maxAutonomy, rec.testsRef, rec.status, installedBy],
    );
    await this.db.query(
      `INSERT INTO skill_versions (skill_id, semver, hash, legal_basis, review_by, owner, max_taint, risk_class, ci_status)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        version.skillId,
        version.semver,
        version.hash,
        version.legalBasis,
        version.reviewBy,
        version.owner,
        version.maxTaint,
        version.riskClass,
        version.ciStatus,
      ],
    );
  }

  async updateSkillStatus(id: string, status: SkillStatus): Promise<void> {
    await this.db.query(`UPDATE skills SET status = $2 WHERE id = $1`, [id, status]);
  }

  async updateCiStatus(skillId: string, semver: string, ciStatus: SkillCiStatus): Promise<void> {
    await this.db.query(
      `UPDATE skill_versions SET ci_status = $3 WHERE skill_id = $1 AND semver = $2`,
      [skillId, semver, ciStatus],
    );
  }

  async skillManifest(skillId: string, semver: string): Promise<SkillManifest | null> {
    const res = await this.db.query(`SELECT manifest FROM skills WHERE id = $1 AND version = $2`, [skillId, semver]);
    const raw = res.rows[0]?.['manifest'];
    if (raw === undefined || raw === null) return null;
    try {
      return parseSkillManifest(typeof raw === 'string' ? JSON.parse(raw) : raw);
    } catch {
      return null; // fail closed: uszkodzony manifest = brak dostępu
    }
  }

  async agentSkillVersions(agentId: string): Promise<Array<{ skill: SkillRecord; version: SkillVersionRecord }>> {
    const res = await this.db.query(
      `SELECT s.id, s.name, s.version, s.max_autonomy, s.tests_ref, s.status,
              sv.skill_id, sv.semver, sv.hash, sv.legal_basis, sv.review_by, sv.owner, sv.max_taint, sv.risk_class, sv.ci_status
         FROM agents a
         JOIN agent_manifests am ON am.id = a.manifest_id
         JOIN skills s ON s.id = ANY (am.skill_version_ids)
         JOIN skill_versions sv ON sv.skill_id = s.id AND sv.semver = s.version
        WHERE a.id = $1`,
      [agentId],
    );
    return res.rows.map((r) => ({ skill: this.rowToSkill(r), version: this.rowToVersion(r) }));
  }
}
