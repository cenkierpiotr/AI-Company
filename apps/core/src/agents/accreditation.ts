import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { AiRegister } from '../compliance/ai-register.js';
import { resolveAutonomy, type ResolveDeps, type AutonomyDecision } from '../policy/autonomy.js';

// M2-T03: akredytacja agentow. Agent bez aktywnej akredytacji nie dziala (review K4, W6).
export type AccreditationStatus = 'active' | 'suspended';

export interface AccreditationRow {
  agentId: string;
  skillId: string;
  accreditedBy: string;
  accreditedAt: Date;
  status: AccreditationStatus;
}

export interface AccreditationRepo {
  list(agentId: string): Promise<AccreditationRow[]>;
  upsertActive(row: { agentId: string; skillId: string; accreditedBy: string; accreditedAt: Date }): Promise<void>;
  /** Zwraca liczbe zmienionych wierszy; skillId null = wszystkie aktywne akredytacje agenta. */
  suspend(agentId: string, skillId: string | null, at: Date): Promise<number>;
}

// Minimalny interfejs rejestru skilli (SkillRegistry z M1-T06 go spelnia po adapterze).
export interface SkillLookup {
  isActive(skillId: string): Promise<boolean>;
}

export class InMemoryAccreditationRepo implements AccreditationRepo {
  private readonly rows = new Map<string, AccreditationRow>();

  private key(agentId: string, skillId: string): string {
    return `${agentId}:${skillId}`;
  }

  async list(agentId: string): Promise<AccreditationRow[]> {
    return [...this.rows.values()].filter((r) => r.agentId === agentId).map((r) => ({ ...r }));
  }

  async upsertActive(row: { agentId: string; skillId: string; accreditedBy: string; accreditedAt: Date }): Promise<void> {
    this.rows.set(this.key(row.agentId, row.skillId), { ...row, status: 'active' });
  }

  async suspend(agentId: string, skillId: string | null): Promise<number> {
    let count = 0;
    for (const row of this.rows.values()) {
      if (row.agentId !== agentId || row.status !== 'active') continue;
      if (skillId !== null && row.skillId !== skillId) continue;
      row.status = 'suspended';
      count += 1;
    }
    return count;
  }
}

export class PgAccreditationRepo implements AccreditationRepo {
  constructor(private readonly db: Queryable) {}

  async list(agentId: string): Promise<AccreditationRow[]> {
    const { rows } = await this.db.query(
      'SELECT agent_id, skill_id, accredited_by, accredited_at, status FROM agent_accreditations WHERE agent_id = $1',
      [agentId],
    );
    return rows.map((r) => ({
      agentId: String(r['agent_id']),
      skillId: String(r['skill_id']),
      accreditedBy: String(r['accredited_by']),
      accreditedAt: new Date(r['accredited_at'] as string | Date),
      status: r['status'] as AccreditationStatus,
    }));
  }

  async upsertActive(row: { agentId: string; skillId: string; accreditedBy: string; accreditedAt: Date }): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_accreditations (agent_id, skill_id, accredited_by, accredited_at, status)
       VALUES ($1, $2, $3, $4, 'active')
       ON CONFLICT (agent_id, skill_id) DO UPDATE SET
         status = 'active', suspended_at = NULL,
         accredited_by = EXCLUDED.accredited_by, accredited_at = EXCLUDED.accredited_at`,
      [row.agentId, row.skillId, row.accreditedBy, row.accreditedAt.toISOString()],
    );
  }

  async suspend(agentId: string, skillId: string | null, at: Date): Promise<number> {
    const { rows } = await this.db.query(
      `UPDATE agent_accreditations SET status = 'suspended', suspended_at = $3
        WHERE agent_id = $1 AND status = 'active' AND ($2::uuid IS NULL OR skill_id = $2::uuid)
        RETURNING id`,
      [agentId, skillId, at.toISOString()],
    );
    return rows.length;
  }
}

export type AccreditResult = { ok: true } | { ok: false; error: ActionableError };

export async function accreditAgent(
  deps: { repo: AccreditationRepo; register: AiRegister; skills: SkillLookup; audit: AuditSink; clock: Clock },
  req: { actor: { id: string; role: string }; agentId: string; skillId: string; correlationId: string },
): Promise<AccreditResult> {
  const cid = req.correlationId;
  if (req.actor.role !== 'admin') {
    return { ok: false, error: createError({ code: 'FORBIDDEN', message: 'Akredytacje agentow nadaje tylko admin.', correlation_id: cid }) };
  }
  if ((await deps.register.linkedSystem(req.agentId)) === null) {
    return {
      ok: false,
      error: createError({
        code: 'AI_SYSTEM_NOT_REGISTERED',
        message: `Agent ${req.agentId} nie ma wpisu w rejestrze systemow AI; akredytacja niemozliwa.`,
        correlation_id: cid,
      }),
    };
  }
  if (!(await deps.skills.isActive(req.skillId))) {
    return {
      ok: false,
      error: createError({
        code: 'VALIDATION_FAILED',
        message: 'Skill nie jest aktywny.',
        correlation_id: cid,
        field_errors: [{ field: 'skill_id', message: 'Skill nie jest aktywny.' }],
      }),
    };
  }
  await deps.repo.upsertActive({
    agentId: req.agentId,
    skillId: req.skillId,
    accreditedBy: req.actor.id,
    accreditedAt: deps.clock.now(),
  });
  await deps.audit.append({
    actor: { kind: 'human', id: req.actor.id },
    action: 'agent.accreditation.granted',
    meta: { agent_id: req.agentId, target_id: req.skillId, result: 'granted', correlation_id: cid },
  });
  return { ok: true };
}

export async function suspendAccreditation(
  deps: { repo: AccreditationRepo; audit: AuditSink; clock: Clock },
  req: { agentId: string; skillId?: string | null; trigger: string; correlationId?: string },
): Promise<number> {
  const count = await deps.repo.suspend(req.agentId, req.skillId ?? null, deps.clock.now());
  await deps.audit.append({
    actor: { kind: 'system', id: 'accreditation-guard' },
    action: 'agent.accreditation.suspended',
    meta: {
      agent_id: req.agentId,
      trigger: req.trigger,
      result: 'suspended',
      count,
      ...(req.correlationId ? { correlation_id: req.correlationId } : {}),
    },
  });
  return count;
}

export async function isAccredited(repo: AccreditationRepo, agentId: string): Promise<boolean> {
  return (await repo.list(agentId)).some((r) => r.status === 'active');
}

export async function requireAccreditation(repo: AccreditationRepo, agentId: string, correlationId: string): Promise<AccreditResult> {
  if (await isAccredited(repo, agentId)) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'AGENT_NOT_ACCREDITED',
      message: `Agent ${agentId} nie ma aktywnej akredytacji.`,
      correlation_id: correlationId,
    }),
  };
}

// Efektywna autonomia tylko dla akredytowanych: min(manifest, instancja, agent) z M1-T05.
export async function resolveAccreditedAutonomy(
  deps: ResolveDeps & { accreditations: AccreditationRepo },
  agentId: string,
  correlationId: string,
): Promise<{ ok: true; decision: AutonomyDecision } | { ok: false; error: ActionableError }> {
  const acc = await requireAccreditation(deps.accreditations, agentId, correlationId);
  if (!acc.ok) return { ok: false, error: acc.error };
  return { ok: true, decision: await resolveAutonomy(deps, agentId) };
}
