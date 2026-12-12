import type { AuditSink, Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { AccreditationRepo } from './accreditation.js';
import { InMemoryAccreditationRepo, PgAccreditationRepo } from './accreditation.js';

// Auto-akredytacja agentow wg ustawienia instancji ACOS_AUTO_ACCREDIT (decyzja uzytkownika 09.12.2026).
// Po aktywacji agenta system nadaje akredytacje na wszystkie AKTYWNE skille z jego manifestu (agent_manifests.skill_version_ids
// zawiera skills.id). accredited_by = czlowiek, ktory zatwierdzil/aktywowal (FK user_accounts). Agent klasy `critical` NIGDY auto.

/**
 * Domyslnie WYLACZONE (decyzja uzytkownika 09.12.2026, zmiana z ON): wlacza wylacznie przelacznik `auto_accreditation`
 * w feature_settings (admin, panel/API). ACOS_AUTO_ACCREDIT wymusza OFF ("0" albo wartosc nierozpoznana), ale NIGDY nie wlacza.
 * Brak serwisu ustawien, brak wiersza albo blad odczytu = wylaczone (fail closed dla mechanizmu uprawnien).
 */
export async function isAutoAccreditEnabled(env: Record<string, string | undefined>, flags?: { isEnabled(key: 'auto_accreditation'): Promise<boolean> }): Promise<boolean> {
  const v = env['ACOS_AUTO_ACCREDIT']?.trim();
  if (v !== undefined && v !== '' && v !== '1') return false;
  if (!flags) return false;
  return flags.isEnabled('auto_accreditation');
}

export interface AutoAccreditAgentInfo {
  agentId: string;
  status: string;
  riskClass: string;
  /** skills.id z manifestu agenta. */
  skillIds: string[];
}

export interface AutoAccreditStore {
  /** Agent wskazany po agents.id albo po person_id. */
  findAgent(ref: { agentId: string } | { personId: string }): Promise<AutoAccreditAgentInfo | null>;
  /** Podzbior skillIds ze statusem active. */
  activeSkillIds(skillIds: string[]): Promise<string[]>;
  /** Czy to istniejace, aktywne konto czlowieka (FK accredited_by). */
  humanAccountExists(id: string): Promise<boolean>;
  /** Wszystkie id agentow (status active) do backfillu. */
  activeAgentIds(): Promise<string[]>;
}

export interface AutoAccreditScope {
  store: AutoAccreditStore;
  repo: AccreditationRepo;
  tx?: unknown;
}

export interface AutoAccreditDeps {
  /** Wartosc stala albo funkcja (sprawdzana przy kazdym wywolaniu, np. przelacznik z DB z cache). */
  enabled: boolean | (() => Promise<boolean>);
  audit: AuditSink;
  clock: Clock;
  /** Jednostka pracy (jedna transakcja DB dla akredytacji i audytu). Brak = tryb pamieciowy. */
  unit: <T>(fn: (s: AutoAccreditScope) => Promise<T>) => Promise<T>;
}

export type AutoAccreditStatus = 'disabled' | 'not_found' | 'not_active' | 'critical_skipped' | 'no_actor' | 'ok';

export interface AutoAccreditResult {
  status: AutoAccreditStatus;
  granted: string[];
  /** Skille pominiete: nieaktywne albo juz majace akredytacje (aktywna lub zawieszona; zawieszenia nie cofamy). */
  skipped: string[];
}

export async function autoAccreditAgent(
  deps: AutoAccreditDeps,
  req: { agent: { agentId: string } | { personId: string }; actorId: string; correlationId?: string },
): Promise<AutoAccreditResult> {
  const none = (status: AutoAccreditStatus): AutoAccreditResult => ({ status, granted: [], skipped: [] });
  const enabled = typeof deps.enabled === 'function' ? await deps.enabled() : deps.enabled;
  if (!enabled) return none('disabled');
  return deps.unit(async (s) => {
    const agent = await s.store.findAgent(req.agent);
    if (!agent) return none('not_found');
    if (agent.status !== 'active') return none('not_active');
    if (agent.riskClass === 'critical') return none('critical_skipped');
    if (!(await s.store.humanAccountExists(req.actorId))) return none('no_actor');
    const wanted = [...new Set(agent.skillIds)];
    const active = new Set(await s.store.activeSkillIds(wanted));
    const existing = new Set((await s.repo.list(agent.agentId)).map((r) => r.skillId));
    const granted: string[] = [];
    const skipped: string[] = [];
    for (const skillId of wanted) {
      if (!active.has(skillId) || existing.has(skillId)) {
        skipped.push(skillId);
        continue;
      }
      await s.repo.upsertActive({ agentId: agent.agentId, skillId, accreditedBy: req.actorId, accreditedAt: deps.clock.now() });
      await deps.audit.append(
        {
          actor: { kind: 'human', id: req.actorId },
          action: 'agent.accreditation.granted',
          meta: {
            agent_id: agent.agentId,
            target_id: skillId,
            result: 'granted',
            trigger: 'auto_policy',
            ...(req.correlationId ? { correlation_id: req.correlationId } : {}),
          },
        },
        s.tx === undefined ? undefined : { tx: s.tx },
      );
      granted.push(skillId);
    }
    return { status: 'ok', granted, skipped };
  });
}

/** Backfill: aktywni agenci wg tych samych regul; idempotentny (istniejace akredytacje pomijane). */
export async function backfillAccreditations(
  deps: AutoAccreditDeps & { listAgents: () => Promise<string[]> },
  req: { actorId: string; correlationId?: string },
): Promise<{ agents: number; granted: number; byStatus: Record<string, number> }> {
  const ids = await deps.listAgents();
  const byStatus: Record<string, number> = {};
  let granted = 0;
  for (const agentId of ids) {
    const r = await autoAccreditAgent(deps, { agent: { agentId }, actorId: req.actorId, ...(req.correlationId ? { correlationId: req.correlationId } : {}) });
    byStatus[r.status] = (byStatus[r.status] ?? 0) + 1;
    granted += r.granted.length;
  }
  return { agents: ids.length, granted, byStatus };
}

export class PgAutoAccreditStore implements AutoAccreditStore {
  constructor(private readonly db: Queryable) {}

  async findAgent(ref: { agentId: string } | { personId: string }): Promise<AutoAccreditAgentInfo | null> {
    const col = 'agentId' in ref ? 'a.id' : 'a.person_id';
    const { rows } = await this.db.query(
      `SELECT a.id, a.status, a.risk_class, m.skill_version_ids
         FROM agents a JOIN agent_manifests m ON m.id = a.manifest_id WHERE ${col} = $1`,
      ['agentId' in ref ? ref.agentId : ref.personId],
    );
    const r = rows[0];
    if (!r) return null;
    return { agentId: String(r['id']), status: String(r['status']), riskClass: String(r['risk_class']), skillIds: ((r['skill_version_ids'] as string[] | null) ?? []).map(String) };
  }

  async activeSkillIds(skillIds: string[]): Promise<string[]> {
    if (skillIds.length === 0) return [];
    const { rows } = await this.db.query(`SELECT id FROM skills WHERE id = ANY($1::uuid[]) AND status = 'active'`, [skillIds]);
    return rows.map((r) => String(r['id']));
  }

  async humanAccountExists(id: string): Promise<boolean> {
    const { rows } = await this.db.query(`SELECT 1 FROM user_accounts WHERE id = $1::uuid AND is_active`, [id]);
    return rows.length > 0;
  }

  async activeAgentIds(): Promise<string[]> {
    const { rows } = await this.db.query(`SELECT id FROM agents WHERE status = 'active' ORDER BY created_at, id`);
    return rows.map((r) => String(r['id']));
  }
}

interface PoolLike {
  connect(): Promise<Queryable & { release(): void }>;
}

/** Jednostka pracy na Postgresie: BEGIN/COMMIT na jednym kliencie; audyt dolacza do tej samej transakcji (opts.tx). */
export function pgAutoAccreditUnit(pool: PoolLike): AutoAccreditDeps['unit'] {
  return async (fn) => {
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const out = await fn({ store: new PgAutoAccreditStore(client), repo: new PgAccreditationRepo(client), tx: client });
      await client.query('COMMIT');
      return out;
    } catch (e) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw e;
    } finally {
      client.release();
    }
  };
}

/** Jednostka pamieciowa (testy). */
export function memoryAutoAccreditUnit(store: AutoAccreditStore, repo: AccreditationRepo = new InMemoryAccreditationRepo()): AutoAccreditDeps['unit'] {
  return (fn) => fn({ store, repo });
}
