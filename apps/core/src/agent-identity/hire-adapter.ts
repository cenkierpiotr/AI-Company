import type { AgentIdentityRepo } from '@acos/db';
import type postgres from 'postgres';
import type { AgentHirePort } from '../ai-hr/service.js';
import type { TeamRepo } from '../teams/repo.js';
import { EMAIL_DOMAIN } from './seed-data.js';
import { agentUuidFor, type IdentitySeedPort } from './seed.js';

// Wspolny port AI HR -> rejestr tozsamosci agentow (W8; tworzenie agentow przez POST /agents to zakres W6).
// Tozsamosc agenta powstaje wylacznie tu, przez AgentIdentityRepo, po zatwierdzeniu czlowieka (sprawdza AiHrService).
export function createAgentHirePort(deps: {
  identity: IdentitySeedPort;
  teams?: Pick<TeamRepo, 'addMember'>;
}): AgentHirePort {
  return {
    async hire(spec) {
      // Stabilny agent_id per szkic roli: ponowne wywolanie (retry, wznowienie) nie tworzy drugiego agenta.
      const agentUuid = agentUuidFor(`ai-hr:${spec.draftId}`);
      let created = false;
      let existing = await deps.identity.find(agentUuid);
      if (!existing) {
        await deps.identity.ensureAgent(agentUuid);
        const short = spec.draftId.replace(/-/g, '').slice(0, 8);
        const c = await deps.identity.create({ agentId: agentUuid, firstName: 'Agent', lastName: spec.jobTitle.slice(0, 60), email: `${spec.roleCode.replace(/_/g, '.')}.${short}@${EMAIL_DOMAIN}` });
        existing = { id: c.id, hasProfile: false };
        created = true;
      }
      if (!existing.hasProfile) await deps.identity.addProfileVersion(existing.id, { jobTitle: spec.jobTitle, style: spec.style });
      if (spec.teamId && deps.teams) {
        const r = await deps.teams.addMember(spec.teamId, agentUuid, 'member');
        if (r === 'unknown_team') throw Object.assign(new Error('Nieznany zespół.'), { code: 'TEAM_NOT_FOUND' });
        if (r === 'unknown_person') throw new Error('Agent nie istnieje w rejestrze osób (ensureAgent nie zadziałał).');
      }
      return { identityId: existing.id, created };
    },
  };
}

/** Adapter Postgres portu tozsamosci (te same zapytania co w seed-cli.ts). */
export function createPgIdentityPort(sql: postgres.Sql, repo: Pick<AgentIdentityRepo, 'create' | 'addProfileVersion'>, source = 'ai-hr-hire'): IdentitySeedPort {
  return {
    async find(agentUuid) {
      const [r] = await sql<{ id: string; has_profile: boolean }[]>`
        SELECT i.id, EXISTS (SELECT 1 FROM agent_profile_versions v WHERE v.identity_id = i.id) AS has_profile
        FROM agent_identities i WHERE i.agent_id = ${agentUuid}`;
      return r ? { id: r.id, hasProfile: r.has_profile } : undefined;
    },
    async ensureAgent(agentUuid) {
      await sql`INSERT INTO people (id, kind) VALUES (${agentUuid}, 'agent') ON CONFLICT DO NOTHING`;
      await sql`INSERT INTO agent_worker_profiles (agent_id) VALUES (${agentUuid}) ON CONFLICT DO NOTHING`;
    },
    create: (input) => repo.create(input),
    addProfileVersion: (id, p) => repo.addProfileVersion(id, p, source),
  };
}
