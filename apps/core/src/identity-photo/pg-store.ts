import { PHOTO_AI_LABEL_CODE } from './label.js';
import type { PhotoRecord, PhotoStatus, PhotoStore } from './store.js';

/** Minimalny interfejs zapytan (pg.Pool / klient). */
interface PgQueryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Record<string, unknown>[]; rowCount: number | null }>;
}

/** Magazyn zdjec w Postgresie (tabela agent_photos, migracja 0062). */
export class PgPhotoStore implements PhotoStore {
  constructor(private readonly db: PgQueryable) {}

  async create(rec: { jobId: string; identityId: string; status?: PhotoStatus }): Promise<void> {
    await this.db.query(
      `INSERT INTO agent_photos (omnius_job_id, identity_id, status) VALUES ($1, $2, $3)
       ON CONFLICT (omnius_job_id) DO NOTHING`,
      [rec.jobId, rec.identityId, rec.status ?? 'requested'],
    );
  }
  async get(jobId: string): Promise<PhotoRecord | undefined> {
    return this.one(`WHERE omnius_job_id = $1`, jobId);
  }
  async getByPhotoRef(photoRef: string): Promise<PhotoRecord | undefined> {
    return this.one(`WHERE id = $1::uuid`, photoRef);
  }
  private async one(where: string, value: string): Promise<PhotoRecord | undefined> {
    const r = await this.db.query(
      `SELECT id, omnius_job_id, identity_id, status, asset_ref, asset_sha256, failure_code FROM agent_photos ${where}`,
      [value],
    );
    const row = r.rows[0];
    if (!row) return undefined;
    return {
      photoRef: row['id'] as string,
      jobId: row['omnius_job_id'] as string,
      identityId: row['identity_id'] as string,
      status: row['status'] as PhotoStatus,
      aiLabel: PHOTO_AI_LABEL_CODE,
      ...(row['asset_ref'] ? { assetRef: row['asset_ref'] as string } : {}),
      ...(row['asset_sha256'] ? { assetSha256: row['asset_sha256'] as string } : {}),
      ...(row['failure_code'] ? { failureCode: row['failure_code'] as string } : {}),
    };
  }
  async complete(jobId: string, r: { assetRef: string; assetSha256: string }): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE agent_photos SET status = 'ready', asset_ref = $2, asset_sha256 = $3, completed_at = now()
       WHERE omnius_job_id = $1 AND status = 'requested'`,
      [jobId, r.assetRef, r.assetSha256],
    );
    return (res.rowCount ?? 0) > 0;
  }
  async fail(jobId: string, failureCode: string): Promise<boolean> {
    const res = await this.db.query(
      `UPDATE agent_photos SET status = 'failed', failure_code = $2, completed_at = now()
       WHERE omnius_job_id = $1 AND status = 'requested'`,
      [jobId, failureCode],
    );
    return (res.rowCount ?? 0) > 0;
  }
}
