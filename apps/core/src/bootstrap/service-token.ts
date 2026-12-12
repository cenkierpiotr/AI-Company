import type { AuditSink } from '@acos/contracts';
import type { AuditPool } from '../audit/pool.js';
import type { TokenService } from '../auth/tokens.js';

export interface IssueServiceTokenDeps {
  pool: Pick<AuditPool, 'query'>;
  audit: AuditSink;
  tokens: TokenService;
}

export interface IssueServiceTokenInput {
  agentId: string;
  ttlSec: number;
  systemActorId: string;
}

/**
 * Wydaje token serwisowy (JWT HS256, `agent_id`, `jti`, TTL) dla zarejestrowanego, aktywnego agenta.
 * Wpis w audycie zawiera jti (bez samego tokenu), co pozwala go pozniej odwolac. Token zwracany wywolujacemu
 * (CLI wypisuje go na stdout, instalator zapisuje do sekretu agent_service_token).
 */
export async function issueServiceToken(deps: IssueServiceTokenDeps, input: IssueServiceTokenInput): Promise<string> {
  if (!Number.isFinite(input.ttlSec) || input.ttlSec < 60) throw new Error('issue-service-token: TTL musi wynosic co najmniej 60 s');
  const a = await deps.pool.query('SELECT status FROM agents WHERE id = $1', [input.agentId]);
  const row = a.rows[0] as { status?: string } | undefined;
  if (!row) throw new Error(`issue-service-token: agent ${input.agentId} nie istnieje (uruchom migrate register-service-agent)`);
  if (row.status !== 'active') throw new Error(`issue-service-token: agent ${input.agentId} ma status ${String(row.status)}, wymagany active`);
  const token = await deps.tokens.sign({ agent_id: input.agentId }, input.ttlSec);
  const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { jti?: string };
  await deps.audit.append({
    actor: { kind: 'system', id: input.systemActorId },
    action: 'auth.service_token_issued',
    meta: { target_id: input.agentId, jti: payload.jti, ttl_sec: input.ttlSec, kind: 'service_token' },
  });
  return token;
}
