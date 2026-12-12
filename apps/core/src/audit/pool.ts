// Minimalny interfejs puli Postgresa używany przez audyt (kompatybilny z pg.Pool, łatwy do atrapy).
export interface AuditClient {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  release(): void;
}

export interface AuditPool {
  query(text: string, params?: unknown[]): Promise<{ rows: unknown[] }>;
  connect(): Promise<AuditClient>;
}
