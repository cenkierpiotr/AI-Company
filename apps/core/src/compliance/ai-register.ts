import { createError, type ActionableError } from '@acos/contracts';
import type { AgentRegisterLinkRepo, AiSystemRepo } from './repos.js';

// M1-T13: walidacja rejestru systemow AI. Kazdy agent musi wskazywac pozycje rejestru;
// bez wpisu w ai_systems agent nie moze zostac aktywowany (AI Act: rejestr i nadzor).

export type LinkCheckResult = { ok: true; error?: undefined } | { ok: false; error: ActionableError };

// Czysta funkcja: sprawdza powiazanie agenta z pozycja rejestru.
export function aiSystemLinkCheck(input: { agentId: string; systemId: string | null }): LinkCheckResult {
  if (input.systemId !== null) return { ok: true };
  return {
    ok: false,
    error: createError({
      code: 'AI_SYSTEM_NOT_REGISTERED',
      message: `Agent ${input.agentId} nie wskazuje pozycji rejestru ai_systems i nie moze zostac aktywowany.`,
      correlation_id: input.agentId,
    }),
  };
}

export interface AiRegister {
  linkedSystem(agentId: string): Promise<string | null>;
  systemExists(systemId: string): Promise<boolean>;
  linkAgent(agentId: string, systemId: string): Promise<void>;
  updateAgentStatus(agentId: string, status: 'inactive' | 'active' | 'suspended'): Promise<void>;
}

// Wspolny widok repozytoriow jako rejestr dla walidacji aktywacji.
export class InMemoryAiRegister implements AiRegister {
  private readonly systems = new Set<string>();
  private readonly links = new Map<string, string>();
  private readonly statuses = new Map<string, string>();
  private updateCount = 0;

  seedSystem(id: string): void {
    this.systems.add(id);
  }

  link(agentId: string, systemId: string): void {
    this.links.set(agentId, systemId);
  }

  async linkedSystem(agentId: string): Promise<string | null> {
    return this.links.get(agentId) ?? null;
  }

  async systemExists(systemId: string): Promise<boolean> {
    return this.systems.has(systemId);
  }

  async linkAgent(agentId: string, systemId: string): Promise<void> {
    this.links.set(agentId, systemId);
  }

  async updateAgentStatus(agentId: string, _status: string): Promise<void> {
    this.updateCount += 1;
    this.statuses.set(agentId, _status);
  }

  statusOf(agentId: string): string | undefined {
    return this.statuses.get(agentId);
  }

  get updates(): number {
    return this.updateCount;
  }
}

// Walidacja przy aktywacji agenta: agent bez wpisu w ai_systems jest odrzucany,
// system o nieznanym id tez (zapobiega martwym powiazaniom w rejestrze).
// Po sukcesie zapisuje powiazanie i status active (trigger w bazie i tak by odmowil
// statusu active bez ai_system_id, ale aplikacja pilnuje tego z wyraznym kodem bledu).
export async function agentActivationCheck(
  register: AiRegister,
  input: { agentId: string; systemId: string | null },
): Promise<LinkCheckResult> {
  const link = aiSystemLinkCheck(input);
  if (!link.ok) return link;
  if (!(await register.systemExists(input.systemId as string))) {
    return {
      ok: false,
      error: createError({
        code: 'NOT_FOUND',
        message: `Pozycja rejestru ai_systems o id ${input.systemId} nie istnieje.`,
        correlation_id: input.agentId,
      }),
    };
  }
  await register.linkAgent(input.agentId, input.systemId as string);
  await register.updateAgentStatus(input.agentId, 'active');
  return { ok: true };
}

// Adaptacja repozytoriow na interfejs AiRegister (uzywana w trasach admina).
export class RepoAiRegister implements AiRegister {
  constructor(
    private readonly systems: AiSystemRepo,
    private readonly links: AgentRegisterLinkRepo,
  ) {}

  async linkedSystem(agentId: string): Promise<string | null> {
    return this.links.linkedSystem(agentId);
  }

  async systemExists(systemId: string): Promise<boolean> {
    return (await this.systems.find(systemId)) !== null;
  }

  async linkAgent(agentId: string, systemId: string): Promise<void> {
    await this.links.link(agentId, systemId);
  }

  async updateAgentStatus(_agentId: string, _status: string): Promise<void> {
    // Status agenci zapisuje warstwa agentow; tutaj walidujemy i wiazemy z rejestrem.
    void _agentId;
    void _status;
  }
}
