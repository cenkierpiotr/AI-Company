import { createHash, timingSafeEqual } from 'node:crypto';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MIN_TOKEN_LEN = 32;

const sha = (s: string): Buffer => createHash('sha256').update(s).digest();

/**
 * Rejestr tokenów serwisowych: token -> agents.id. Konfiguracja statyczna (plik sekretów,
 * `{ "<agents.id>": "<token>" }`), bez migracji. Porównanie po sha256 w stałym czasie.
 */
export class ServiceTokenRegistry {
  private readonly entries: { hash: Buffer; agentId: string }[] = [];

  constructor(map: Record<string, string>) {
    const seen = new Set<string>();
    for (const [agentId, token] of Object.entries(map)) {
      if (!UUID.test(agentId)) throw new Error(`Identyfikator agenta nie jest UUID: ${agentId}`);
      if (typeof token !== 'string' || token.length < MIN_TOKEN_LEN) {
        throw new Error(`Token serwisowy agenta ${agentId} ma mniej niż ${MIN_TOKEN_LEN} znaków`);
      }
      if (seen.has(token)) throw new Error('Token serwisowy powtarza się dla różnych agentów');
      seen.add(token);
      this.entries.push({ hash: sha(token), agentId });
    }
  }

  static fromJson(json: string): ServiceTokenRegistry {
    const parsed: unknown = JSON.parse(json);
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      throw new Error('Plik tokenów serwisowych musi być obiektem {agent_id: token}');
    }
    return new ServiceTokenRegistry(parsed as Record<string, string>);
  }

  resolve(token: string): string | undefined {
    if (!token) return undefined;
    const h = sha(token);
    let found: string | undefined;
    for (const e of this.entries) if (timingSafeEqual(e.hash, h)) found = e.agentId;
    return found;
  }

  resolveAuthorization(header: string | undefined): string | undefined {
    if (!header) return undefined;
    const m = /^Bearer (.+)$/.exec(header);
    return m ? this.resolve(m[1]!) : undefined;
  }
}
