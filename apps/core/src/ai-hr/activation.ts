import { agentUuidFor } from '../agent-identity/seed.js';

/**
 * Aktywacja zatrudnionego agenta po zatwierdzeniu czlowieka.
 * Wynik: activated (status zmieniony), already_active (idempotencja), blocked_no_agent (brak wiersza agents dla osoby),
 * blocked_no_register (zarezerwowane: trigger bazy wymaga ai_system_id; adapter Pg tworzy wpis ai_systems przy aktywacji, wiec zwykle nie wystepuje).
 */
export type ActivationResult = 'activated' | 'already_active' | 'blocked_no_agent' | 'blocked_no_register';

export interface AgentActivationPort {
  activate(draftId: string): Promise<ActivationResult>;
}

/** Magazyn in-memory (testy): zbior znanych agentow z opcjonalnym wpisem rejestru. */
export class InMemoryAgentActivation implements AgentActivationPort {
  readonly status = new Map<string, 'inactive' | 'active'>();
  private readonly registered = new Set<string>();

  /** Dodaje wiersz agents (inactive) dla szkicu roli. */
  seed(draftId: string, opts: { aiSystemId?: boolean } = {}): void {
    const id = agentUuidFor(`ai-hr:${draftId}`);
    this.status.set(id, 'inactive');
    if (opts.aiSystemId) this.registered.add(id);
  }

  /** Czy agent ma wpis rejestru AI (po aktywacji zawsze tak). */
  hasRegisterEntry(draftId: string): boolean {
    return this.registered.has(agentUuidFor(`ai-hr:${draftId}`));
  }

  statusOf(draftId: string): 'inactive' | 'active' | undefined {
    return this.status.get(agentUuidFor(`ai-hr:${draftId}`));
  }

  async activate(draftId: string): Promise<ActivationResult> {
    const id = agentUuidFor(`ai-hr:${draftId}`);
    const s = this.status.get(id);
    if (!s) return 'blocked_no_agent';
    if (s === 'active') return 'already_active';
    // Jak w adapterze Pg: brak wpisu rejestru AI = tworzymy go przy aktywacji.
    this.registered.add(id);
    this.status.set(id, 'active');
    return 'activated';
  }
}
