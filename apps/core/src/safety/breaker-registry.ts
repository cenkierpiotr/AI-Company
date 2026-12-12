import { CircuitBreaker, type BreakerConfig, type CounterStore } from './counter-store.js';

const NAME_RE = /^[a-z0-9._-]+$/;

/** Rejestr nazwanych circuit breakerow; stan w CounterStore (Postgres), rejestr trzyma tylko instancje. */
export class BreakerRegistry {
  private readonly items = new Map<string, { cfg: BreakerConfig; breaker: CircuitBreaker }>();
  constructor(private readonly store: CounterStore) {}

  register(name: string, cfg: BreakerConfig): CircuitBreaker {
    if (!NAME_RE.test(name)) throw new Error(`breaker: niedozwolona nazwa "${name}"`);
    const existing = this.items.get(name);
    if (existing) {
      if (JSON.stringify(existing.cfg) !== JSON.stringify(cfg)) throw new Error(`breaker: "${name}" juz zarejestrowany z inna konfiguracja`);
      return existing.breaker;
    }
    const breaker = new CircuitBreaker(name, cfg, this.store);
    this.items.set(name, { cfg, breaker });
    return breaker;
  }

  async snapshot(): Promise<Array<{ name: string; open: boolean }>> {
    const names = [...this.items.keys()].sort();
    return Promise.all(names.map(async (name) => ({ name, open: await this.items.get(name)!.breaker.isOpen() })));
  }
}
