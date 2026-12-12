import type postgres from 'postgres';
import type { LiteracyRecord, NewReport, StoredReport, WhistleStatus, WhistleStore } from './store.js';

// Magazyn zgłoszeń nieprawidłowości i rekordów szkoleń AI literacy na Postgresie (M1-T15).
// whistle_reports trzyma wyłącznie szyfrogram (referencja do pii_vault + kopia koperty),
// numer sprawy, status i termin potwierdzenia; żadnych danych identyfikujących zgłaszającego.

interface ReportRow {
  id: string;
  case_number: string;
  received_at: Date;
  ciphertext: Buffer;
  vault_ref: string;
  status: WhistleStatus;
  ack_due_at: Date | null;
}

interface LiteracyRow {
  id: string;
  person_id: string;
  module: string;
  completed_at: Date;
}

const toStored = (r: ReportRow): StoredReport => ({
  id: r.id,
  caseNumber: r.case_number,
  receivedAt: r.received_at,
  ciphertext: r.ciphertext,
  vaultRef: r.vault_ref,
  status: r.status,
  ackDueAt: r.ack_due_at ?? undefined,
});

const toListed = (r: Omit<ReportRow, 'ciphertext' | 'vault_ref'>): Omit<StoredReport, 'ciphertext' | 'vaultRef'> => ({
  id: r.id,
  caseNumber: r.case_number,
  receivedAt: r.received_at,
  status: r.status,
  ackDueAt: r.ack_due_at ?? undefined,
});

const toLiteracy = (r: LiteracyRow): LiteracyRecord => ({
  id: r.id,
  personId: r.person_id,
  module: r.module,
  completedAt: r.completed_at,
});

export class PgWhistleStore implements WhistleStore {
  constructor(private readonly sql: postgres.Sql) {}

  async insertReport(r: NewReport): Promise<{ id: string }> {
    const [row] = await this.sql<{ id: string }[]>`
      INSERT INTO whistle_reports (case_number, ciphertext, vault_ref, ack_due_at)
      VALUES (${r.caseNumber}, ${r.ciphertext}, ${r.vaultRef}, ${r.ackDueAt})
      RETURNING id`;
    return { id: row!.id };
  }

  async listReports(): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'>[]> {
    const rows = await this.sql<ReportRow[]>`
      SELECT id, case_number, received_at, status, ack_due_at
      FROM whistle_reports ORDER BY received_at DESC`;
    return rows.map((r) => toListed(r));
  }

  async findReport(id: string): Promise<StoredReport | undefined> {
    const [r] = await this.sql<ReportRow[]>`
      SELECT id, case_number, received_at, ciphertext, vault_ref, status, ack_due_at
      FROM whistle_reports WHERE id = ${id}`;
    return r ? toStored(r) : undefined;
  }

  async findByCaseNumber(caseNumber: string): Promise<Omit<StoredReport, 'ciphertext' | 'vaultRef'> | undefined> {
    const [r] = await this.sql<ReportRow[]>`
      SELECT id, case_number, received_at, status, ack_due_at
      FROM whistle_reports WHERE case_number = ${caseNumber}`;
    return r ? toListed(r) : undefined;
  }

  async acknowledgeReport(id: string): Promise<boolean> {
    const rows = await this.sql`
      UPDATE whistle_reports SET status = 'acknowledged', ack_due_at = NULL
      WHERE id = ${id} RETURNING id`;
    return rows.length > 0;
  }

  async upsertLiteracy(personId: string, module: string, completedAt: Date): Promise<{ id: string }> {
    const [r] = await this.sql<{ id: string }[]>`
      INSERT INTO ai_literacy_records (person_id, module, completed_at)
      VALUES (${personId}, ${module}, ${completedAt})
      ON CONFLICT (person_id, module) DO UPDATE SET completed_at = EXCLUDED.completed_at
      RETURNING id`;
    return { id: r!.id };
  }

  async listLiteracy(personId: string): Promise<LiteracyRecord[]> {
    const rows = await this.sql<LiteracyRow[]>`
      SELECT id, person_id, module, completed_at
      FROM ai_literacy_records WHERE person_id = ${personId} ORDER BY completed_at DESC`;
    return rows.map(toLiteracy);
  }

  async listAllLiteracy(): Promise<LiteracyRecord[]> {
    const rows = await this.sql<LiteracyRow[]>`
      SELECT id, person_id, module, completed_at
      FROM ai_literacy_records ORDER BY completed_at DESC`;
    return rows.map(toLiteracy);
  }
}
