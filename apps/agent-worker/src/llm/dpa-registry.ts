/**
 * Rejestr umow powierzenia (RODO art. 28): zrodlem prawdy jest tabela `processors` (wpis z podpisanym DPA,
 * zapisywany przez administratora trasa compliance z audytem), a nie flaga srodowiskowa.
 */
export interface DpaRegistry {
  /** true tylko gdy w rejestrze jest podmiot przetwarzajacy (scope=llm) o tej nazwie z data podpisania DPA <= teraz. */
  isConfirmed(processor: string): Promise<boolean>;
}

export interface PgQueryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

/** Potwierdzenie z cache (krotki TTL, tylko wynik pozytywny); blad bazy = brak potwierdzenia (fail-closed). */
export class PgDpaRegistry implements DpaRegistry {
  private readonly ok = new Map<string, number>();

  constructor(
    private readonly db: PgQueryable,
    private readonly ttlMs = 30_000,
    private readonly nowMs: () => number = Date.now,
  ) {}

  async isConfirmed(processor: string): Promise<boolean> {
    const key = processor.toLowerCase();
    const hit = this.ok.get(key);
    if (hit !== undefined && hit > this.nowMs()) return true;
    try {
      const r = await this.db.query(
        `SELECT 1 FROM processors WHERE scope = 'llm' AND lower(name) = $1 AND dpa_signed_at IS NOT NULL AND dpa_signed_at <= now() LIMIT 1`,
        [key],
      );
      if (r.rows.length === 0) {
        this.ok.delete(key);
        return false;
      }
      this.ok.set(key, this.nowMs() + this.ttlMs);
      return true;
    } catch {
      this.ok.delete(key);
      return false;
    }
  }
}

/** Rejestr w pamieci (testy, dev). */
export class StaticDpaRegistry implements DpaRegistry {
  constructor(private readonly names: readonly string[]) {}
  async isConfirmed(processor: string): Promise<boolean> {
    return this.names.some((n) => n.toLowerCase() === processor.toLowerCase());
  }
}
