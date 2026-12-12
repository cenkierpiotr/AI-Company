import type { AgentIdentityRepo } from '@acos/db';
import type { AuditPool } from '../audit/pool.js';
import type { ProfileVersionStore, ProfileVersionView } from './routes.js';

// Zapis: AgentIdentityRepo (postgres.Sql, transakcja z blokada tozsamosci). Odczyt: AuditPool (pg.Pool), tylko SELECT.
const Q_EXISTS = `SELECT 1 FROM agent_identities WHERE id = $1`;
const Q_LIST = `SELECT v.id, v.version, v.is_active, v.job_title, v.created_by, v.created_at,
       s.role_code, s.tone, s.traits, s.phrases, s.formality, s.avg_sentence_words
  FROM agent_profile_versions v JOIN agent_profile_style s ON s.version_id = v.id
  WHERE v.identity_id = $1 ORDER BY v.version DESC`;

export class PgProfileVersionStore implements ProfileVersionStore {
  constructor(
    private readonly repo: Pick<AgentIdentityRepo, 'addProfileVersion'>,
    private readonly pool: AuditPool,
  ) {}

  add(identityId: string, input: Parameters<ProfileVersionStore['add']>[1], correlationId: string): Promise<{ id: string; version: number }> {
    return this.repo.addProfileVersion(identityId, input, correlationId);
  }

  async list(identityId: string): Promise<ProfileVersionView[] | undefined> {
    const ex = await this.pool.query(Q_EXISTS, [identityId]);
    if (ex.rows.length === 0) return undefined;
    const res = await this.pool.query(Q_LIST, [identityId]);
    return (res.rows as Record<string, unknown>[]).map((r) => ({
      id: String(r['id']),
      version: Number(r['version']),
      isActive: Boolean(r['is_active']),
      jobTitle: String(r['job_title']),
      createdBy: r['created_by'] == null ? null : String(r['created_by']),
      createdAt: r['created_at'] instanceof Date ? r['created_at'].toISOString() : String(r['created_at']),
      style: {
        roleCode: String(r['role_code']),
        tone: String(r['tone']) as ProfileVersionView['style']['tone'],
        traits: r['traits'] as string[],
        phrases: r['phrases'] as string[],
        formality: Number(r['formality']),
        avgSentenceWords: Number(r['avg_sentence_words']),
      },
    }));
  }
}
