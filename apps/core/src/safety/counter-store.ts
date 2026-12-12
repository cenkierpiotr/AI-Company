// Liczniki okien czasowych i circuit breaker. Stan w Postgresie (bez Redis).
export interface Clock {
  now(): Date;
}

export interface CounterStore {
  // Zwiększa licznik w bieżącym oknie (nowe okno po upływie windowMs) i zwraca wartość.
  increment(key: string, windowMs: number): Promise<number>;
  // Zwiększa licznik o amount (np. tokeny); semantyka okna jak w increment.
  add(key: string, amount: number, windowMs: number): Promise<number>;
  // Wartość licznika w bieżącym oknie, 0 gdy okno wygasło lub brak wpisu.
  peek(key: string, windowMs: number): Promise<number>;
  reset(key: string): Promise<void>;
}

export interface Queryable {
  query(text: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
}

export class InMemoryCounterStore implements CounterStore {
  private readonly rows = new Map<string, { start: number; count: number }>();
  constructor(private readonly clock: Clock) {}

  async increment(key: string, windowMs: number): Promise<number> {
    const now = this.clock.now().getTime();
    const row = this.rows.get(key);
    if (!row || now - row.start >= windowMs) {
      this.rows.set(key, { start: now, count: 1 });
      return 1;
    }
    row.count += 1;
    return row.count;
  }

  async add(key: string, amount: number, windowMs: number): Promise<number> {
    const now = this.clock.now().getTime();
    const row = this.rows.get(key);
    if (!row || now - row.start >= windowMs) {
      this.rows.set(key, { start: now, count: amount });
      return amount;
    }
    row.count += amount;
    return row.count;
  }

  async peek(key: string, windowMs: number): Promise<number> {
    const row = this.rows.get(key);
    if (!row || this.clock.now().getTime() - row.start >= windowMs) return 0;
    return row.count;
  }

  async reset(key: string): Promise<void> {
    this.rows.delete(key);
  }
}

export class PgCounterStore implements CounterStore {
  constructor(
    private readonly db: Queryable,
    private readonly clock: Clock,
  ) {}

  async increment(key: string, windowMs: number): Promise<number> {
    return this.add(key, 1, windowMs);
  }

  async add(key: string, amount: number, windowMs: number): Promise<number> {
    // Jedno atomowe upsert-owe zapytanie: bez wyścigów między równoległymi workerami.
    const res = await this.db.query(
      `INSERT INTO rate_counters (key, window_start, count)
       VALUES ($1, $2::timestamptz, $4::integer)
       ON CONFLICT (key) DO UPDATE SET
         window_start = CASE WHEN rate_counters.window_start <= $2::timestamptz - make_interval(secs => $3::double precision / 1000)
                             THEN $2::timestamptz ELSE rate_counters.window_start END,
         count = CASE WHEN rate_counters.window_start <= $2::timestamptz - make_interval(secs => $3::double precision / 1000)
                      THEN $4::integer ELSE rate_counters.count + $4::integer END
       RETURNING count`,
      [key, this.clock.now().toISOString(), windowMs, amount],
    );
    return Number(res.rows[0]?.['count'] ?? 0);
  }

  async peek(key: string, windowMs: number): Promise<number> {
    const res = await this.db.query(
      `SELECT count FROM rate_counters
       WHERE key = $1 AND window_start > $2::timestamptz - make_interval(secs => $3::double precision / 1000)`,
      [key, this.clock.now().toISOString(), windowMs],
    );
    return Number(res.rows[0]?.['count'] ?? 0);
  }

  async reset(key: string): Promise<void> {
    await this.db.query('DELETE FROM rate_counters WHERE key = $1', [key]);
  }
}

export interface BreakerConfig {
  threshold: number; // liczba błędów w oknie, która otwiera breaker
  windowMs: number; // okno liczenia błędów
  cooldownMs: number; // czas otwarcia, po którym breaker się zamyka
}

export class CircuitBreaker {
  constructor(
    private readonly name: string,
    private readonly cfg: BreakerConfig,
    private readonly store: CounterStore,
  ) {}

  private get failKey(): string {
    return `breaker:${this.name}:fail`;
  }
  private get openKey(): string {
    return `breaker:${this.name}:open`;
  }

  async recordFailure(): Promise<void> {
    const n = await this.store.increment(this.failKey, this.cfg.windowMs);
    if (n >= this.cfg.threshold) {
      // Otwarcie żyje jako licznik z oknem = cooldown, wygasa samo po czasie.
      await this.store.reset(this.openKey);
      await this.store.increment(this.openKey, this.cfg.cooldownMs);
      await this.store.reset(this.failKey);
    }
  }

  async recordSuccess(): Promise<void> {
    await this.store.reset(this.failKey);
  }

  async isOpen(): Promise<boolean> {
    return (await this.store.peek(this.openKey, this.cfg.cooldownMs)) > 0;
  }
}
