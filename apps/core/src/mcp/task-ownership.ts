/** Źródło własności zadania: który agent jest przypisany do zadania (tasks.agent_id). */
export interface TaskOwnership {
  /** UUID agenta przypisanego do zadania; null gdy zadanie nie istnieje albo nie ma przypisania. */
  agentOf(taskId: string): Promise<string | null>;
}

/** Minimalny port zapytań (zgodny z pg.Pool), by nie wiązać modułu z klientem bazy. */
export interface TaskQueryDb {
  query(sql: string, params: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export class PgTaskOwnership implements TaskOwnership {
  constructor(private readonly db: TaskQueryDb) {}
  async agentOf(taskId: string): Promise<string | null> {
    const r = await this.db.query('SELECT agent_id FROM tasks WHERE id = $1', [taskId]);
    const v = r.rows[0]?.['agent_id'];
    return typeof v === 'string' ? v : null;
  }
}

/** Implementacja w pamięci (testy, e2e). */
export class InMemoryTaskOwnership implements TaskOwnership {
  constructor(private readonly map: Record<string, string> = {}) {}
  assign(taskId: string, agentId: string): void {
    this.map[taskId] = agentId;
  }
  async agentOf(taskId: string): Promise<string | null> {
    return this.map[taskId] ?? null;
  }
}
