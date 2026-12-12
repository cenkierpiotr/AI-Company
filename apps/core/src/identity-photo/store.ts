import { randomUUID } from 'node:crypto';
import { PHOTO_AI_LABEL_CODE } from './label.js';

export type PhotoStatus = 'requested' | 'ready' | 'failed' | 'fallback';

export interface PhotoRecord {
  /** UUID wiersza (agent_photos.id): to jest photo_ref uzywany w ksiazce adresowej i Avatarze. */
  photoRef: string;
  jobId: string;
  identityId: string;
  status: PhotoStatus;
  aiLabel: typeof PHOTO_AI_LABEL_CODE;
  assetRef?: string;
  assetSha256?: string;
  failureCode?: string;
}

export interface PhotoStore {
  create(rec: { jobId: string; identityId: string; status?: PhotoStatus; photoRef?: string }): Promise<void>;
  get(jobId: string): Promise<PhotoRecord | undefined>;
  getByPhotoRef(photoRef: string): Promise<PhotoRecord | undefined>;
  complete(jobId: string, r: { assetRef: string; assetSha256: string }): Promise<boolean>;
  fail(jobId: string, failureCode: string): Promise<boolean>;
}

export class InMemoryPhotoStore implements PhotoStore {
  private readonly rows = new Map<string, PhotoRecord>();
  async create(rec: { jobId: string; identityId: string; status?: PhotoStatus; photoRef?: string }): Promise<void> {
    this.rows.set(rec.jobId, { photoRef: rec.photoRef ?? randomUUID(), jobId: rec.jobId, identityId: rec.identityId, status: rec.status ?? 'requested', aiLabel: PHOTO_AI_LABEL_CODE });
  }
  async get(jobId: string): Promise<PhotoRecord | undefined> {
    return this.rows.get(jobId);
  }
  async getByPhotoRef(photoRef: string): Promise<PhotoRecord | undefined> {
    for (const row of this.rows.values()) if (row.photoRef === photoRef) return row;
    return undefined;
  }
  async complete(jobId: string, r: { assetRef: string; assetSha256: string }): Promise<boolean> {
    const row = this.rows.get(jobId);
    if (!row || row.status !== 'requested') return false;
    this.rows.set(jobId, { ...row, status: 'ready', assetRef: r.assetRef, assetSha256: r.assetSha256 });
    return true;
  }
  async fail(jobId: string, failureCode: string): Promise<boolean> {
    const row = this.rows.get(jobId);
    if (!row || row.status !== 'requested') return false;
    this.rows.set(jobId, { ...row, status: 'failed', failureCode });
    return true;
  }
}
