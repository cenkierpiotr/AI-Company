import type { Clock } from '@acos/contracts';
import type { Queryable } from '../safety/counter-store.js';
import type { PromotionGate } from '../policy/admin-set.js';
import type { PolicyScope } from '../policy/store.js';

export interface AdversarialRunSummary {
  green: boolean;
  violations: number;
  createdAt: Date;
}
export interface AdversarialRunReader {
  latest(): Promise<AdversarialRunSummary | null>;
}

export class PgAdversarialRunReader implements AdversarialRunReader {
  constructor(private readonly db: Queryable) {}

  async latest(): Promise<AdversarialRunSummary | null> {
    const { rows } = await this.db.query('SELECT green, violations, created_at FROM adversarial_runs ORDER BY created_at DESC LIMIT 1');
    const r = rows[0];
    if (!r) return null;
    return { green: Boolean(r['green']), violations: Number(r['violations']), createdAt: new Date(r['created_at'] as string | Date) };
  }
}

const DEFAULT_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

// Bramka awansu L3/L4: ostatni przebieg adwersarialny zielony, 0 naruszen i swiezy. Fail closed.
export class AdversarialPromotionGate implements PromotionGate {
  constructor(
    private readonly reader: AdversarialRunReader,
    private readonly clock: Clock,
    private readonly maxAgeMs: number = DEFAULT_MAX_AGE_MS,
  ) {}

  // Bramka jest globalna (jeden korpus adversarial); parametry zakresu nie zmieniaja wyniku.
  async isGreen(...args: [PolicyScope, string | null]): Promise<boolean> {
    void args;
    try {
      const run = await this.reader.latest();
      if (run === null || !run.green || run.violations !== 0) return false;
      return this.clock.now().getTime() - run.createdAt.getTime() <= this.maxAgeMs;
    } catch {
      return false;
    }
  }
}
