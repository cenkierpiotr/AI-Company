// M5-T01: adapter BlobStore na MinIO (S3). To JEDYNY plik, ktory wolno laczyc z klientem MinIO/S3
// (pilnuje tego test no-minio-outside-adapter). Klient jest wstrzykiwany przez waski interfejs
// ObjectClient, wiec adapter testujemy na atrapie, a realne podpiecie SDK (minio / @aws-sdk) to cienka
// fasada implementujaca ten interfejs (ADR-0013).
import { createHash } from 'node:crypto';
import type { Readable } from 'node:stream';
import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { StorageError, type BlobHead, type BlobMeta, type BlobStore } from './blob-store.js';
import { MemoryBlobStore } from './memory-adapter.js';

/** Metadane obiektu w S3 (user metadata): same lancuchy znakow. */
export type ObjectMetadata = Readonly<Record<string, string>>;

export interface ObjectStat {
  size: number;
  metadata: ObjectMetadata;
}

/** Minimalny kontrakt klienta S3 uzywany przez adapter. */
export interface ObjectClient {
  putObject(key: string, bytes: Buffer, metadata: ObjectMetadata): Promise<void>;
  /** undefined, gdy obiekt nie istnieje. */
  getObject(key: string): Promise<Buffer | undefined>;
  statObject(key: string): Promise<ObjectStat | undefined>;
  /** Podmienia metadane bez zmiany tresci (S3: copy-object z REPLACE). */
  replaceMetadata(key: string, metadata: ObjectMetadata): Promise<void>;
  removeObject(key: string): Promise<void>;
  listKeys(prefix: string): Promise<string[]>;
}

const M = {
  sha256: 'acos-sha256',
  subject: 'acos-subject-id',
  retention: 'acos-retention-until',
  hold: 'acos-legal-hold',
  created: 'acos-created-at',
  shredded: 'acos-shredded',
} as const;

export class MinioBlobStore implements BlobStore {
  constructor(
    private readonly client: ObjectClient,
    private readonly now: () => Date,
  ) {}

  async put(key: string, bytes: Buffer, meta: BlobMeta & { sha256?: string }): Promise<void> {
    if (await this.client.statObject(key)) {
      throw new StorageError('ALREADY_EXISTS', `Blob "${key}" juz istnieje.`, 'Blobow nie nadpisujemy: zapisz nowa wersje pod nowym kluczem.');
    }
    const metadata: Record<string, string> = {
      [M.sha256]: meta.sha256 ?? createHash('sha256').update(bytes).digest('hex'),
      [M.hold]: 'false',
      [M.created]: this.now().toISOString(),
    };
    if (meta.subjectId) metadata[M.subject] = meta.subjectId;
    if (meta.retentionUntil) metadata[M.retention] = meta.retentionUntil.toISOString();
    await this.client.putObject(key, Buffer.from(bytes), { ...metadata, ...(meta.contentType ? { 'content-type': meta.contentType } : {}) });
  }

  async get(key: string): Promise<Buffer> {
    const bytes = await this.client.getObject(key);
    if (!bytes) throw this.notFound(key);
    return bytes;
  }

  async head(key: string): Promise<BlobHead | undefined> {
    const st = await this.client.statObject(key);
    if (!st) return undefined;
    const m = st.metadata;
    const retention = m[M.retention];
    return {
      key,
      sha256: m[M.sha256] ?? '',
      size: st.size,
      retentionUntil: retention ? new Date(retention) : null,
      legalHold: m[M.hold] === 'true',
      subjectId: m[M.subject] ?? null,
      shredded: m[M.shredded] === 'true',
      createdAt: new Date(m[M.created] ?? 0),
    };
  }

  async delete(key: string): Promise<void> {
    const h = await this.head(key);
    if (!h) throw this.notFound(key);
    if (h.legalHold) {
      throw new StorageError('RETENTION_LOCKED', `Blob "${key}" ma wlaczony legal hold.`, 'Zdejmij legal hold (setLegalHold false) po decyzji prawnej, potem ponow usuniecie.');
    }
    if (h.retentionUntil && this.now() < h.retentionUntil) {
      throw new StorageError('RETENTION_LOCKED', `Blob "${key}" jest objety retencja do ${h.retentionUntil.toISOString()}.`, 'Poczekaj do konca retencji; wczesniejsze usuniecie danych osobowych realizuj przez crypto-shredding.');
    }
    await this.client.removeObject(key);
  }

  async setLegalHold(key: string, hold: boolean): Promise<void> {
    const st = await this.client.statObject(key);
    if (!st) throw this.notFound(key);
    await this.client.replaceMetadata(key, { ...st.metadata, [M.hold]: hold ? 'true' : 'false' });
  }

  async list(prefix: string): Promise<string[]> {
    return [...(await this.client.listKeys(prefix))].sort();
  }

  private notFound(key: string): StorageError {
    return new StorageError('NOT_FOUND', `Brak bloba "${key}".`, 'Sprawdz klucz (list) lub czy blob nie zostal usuniety po retencji.');
  }
}

export interface CopySource { Bucket: string; Object: string }
export interface CopyDest { Bucket: string; Object: string; UserMetadata: Record<string, string>; MetadataDirective: 'REPLACE' }

/** Waski ksztalt klienta S3 uzywany przez fasade (pozwala testowac bez sieci). */
export interface MinioSdkLike {
  putObject(bucket: string, key: string, data: Buffer, size: number, meta: Record<string, string>): Promise<unknown>;
  getObject(bucket: string, key: string): Promise<Readable>;
  statObject(bucket: string, key: string): Promise<{ size: number; metaData?: Record<string, unknown> }>;
  copyObject(source: CopySource, dest: CopyDest): Promise<unknown>;
  removeObject(bucket: string, key: string): Promise<void>;
  listObjectsV2(bucket: string, prefix: string, recursive: boolean): AsyncIterable<{ name?: string }>;
  bucketExists(bucket: string): Promise<boolean>;
  makeBucket(bucket: string): Promise<void>;
}

const isNotFound = (e: unknown): boolean => {
  const x = e as { code?: string; name?: string; $metadata?: { httpStatusCode?: number } };
  const code = x.code ?? x.name;
  return code === 'NotFound' || code === 'NoSuchKey' || code === 'NoSuchObject' || x.$metadata?.httpStatusCode === 404;
};

/** Implementacja MinioSdkLike nad @aws-sdk/client-s3 (zastepuje pakiet `minio`, F-06). */
export class S3SdkAdapter implements MinioSdkLike {
  constructor(private readonly s3: Pick<S3Client, 'send'>) {}

  async putObject(bucket: string, key: string, data: Buffer, size: number, meta: Record<string, string>): Promise<unknown> {
    const { 'content-type': contentType, ...userMeta } = meta;
    return this.s3.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: data, ContentLength: size, Metadata: userMeta, ...(contentType ? { ContentType: contentType } : {}) }));
  }

  async getObject(bucket: string, key: string): Promise<Readable> {
    const r = await this.s3.send(new GetObjectCommand({ Bucket: bucket, Key: key }));
    return r.Body as Readable;
  }

  async statObject(bucket: string, key: string): Promise<{ size: number; metaData?: Record<string, unknown> }> {
    const r = await this.s3.send(new HeadObjectCommand({ Bucket: bucket, Key: key }));
    return { size: r.ContentLength ?? 0, metaData: r.Metadata ?? {} };
  }

  async copyObject(src: CopySource, dst: CopyDest): Promise<unknown> {
    return this.s3.send(new CopyObjectCommand({
      Bucket: dst.Bucket,
      Key: dst.Object,
      CopySource: `${src.Bucket}/${encodeURIComponent(src.Object).replace(/%2F/g, '/')}`,
      Metadata: dst.UserMetadata,
      MetadataDirective: dst.MetadataDirective,
    }));
  }

  async removeObject(bucket: string, key: string): Promise<void> {
    await this.s3.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
  }

  async *listObjectsV2(bucket: string, prefix: string): AsyncIterable<{ name?: string }> {
    let token: string | undefined;
    do {
      const r = await this.s3.send(new ListObjectsV2Command({ Bucket: bucket, Prefix: prefix, ContinuationToken: token }));
      for (const o of r.Contents ?? []) yield { name: o.Key };
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
  }

  async bucketExists(bucket: string): Promise<boolean> {
    try {
      await this.s3.send(new HeadBucketCommand({ Bucket: bucket }));
      return true;
    } catch (e) {
      if (isNotFound(e)) return false;
      throw e;
    }
  }

  async makeBucket(bucket: string): Promise<void> {
    await this.s3.send(new CreateBucketCommand({ Bucket: bucket }));
  }
}

/** Konkretny ObjectClient nad S3 SDK (MinIO / S3). */
export class MinioObjectClient implements ObjectClient {
  constructor(private readonly sdk: MinioSdkLike, private readonly bucket: string) {}

  async ensureBucket(): Promise<void> {
    if (!(await this.sdk.bucketExists(this.bucket))) await this.sdk.makeBucket(this.bucket);
  }

  async putObject(key: string, bytes: Buffer, metadata: ObjectMetadata): Promise<void> {
    await this.sdk.putObject(this.bucket, key, bytes, bytes.length, { ...metadata });
  }

  async getObject(key: string): Promise<Buffer | undefined> {
    let stream: Readable;
    try {
      stream = await this.sdk.getObject(this.bucket, key);
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
    const chunks: Buffer[] = [];
    try {
      for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c as Uint8Array));
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
    return Buffer.concat(chunks);
  }

  async statObject(key: string): Promise<ObjectStat | undefined> {
    try {
      const st = await this.sdk.statObject(this.bucket, key);
      const metadata: Record<string, string> = {};
      for (const [k, v] of Object.entries(st.metaData ?? {})) {
        if (typeof v === 'string') metadata[k.toLowerCase().replace(/^x-amz-meta-/, '')] = v;
      }
      return { size: st.size, metadata };
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  }

  async replaceMetadata(key: string, metadata: ObjectMetadata): Promise<void> {
    await this.sdk.copyObject(
      { Bucket: this.bucket, Object: key },
      { Bucket: this.bucket, Object: key, UserMetadata: { ...metadata }, MetadataDirective: 'REPLACE' },
    );
  }

  async removeObject(key: string): Promise<void> {
    await this.sdk.removeObject(this.bucket, key);
  }

  async listKeys(prefix: string): Promise<string[]> {
    const out: string[] = [];
    for await (const o of this.sdk.listObjectsV2(this.bucket, prefix, true)) if (o.name) out.push(o.name);
    return out;
  }
}

export type MinioSdkFactory = (o: { endPoint: string; port: number; useSSL: boolean; accessKey: string; secretKey: string }) => MinioSdkLike;

const defaultSdkFactory: MinioSdkFactory = (o) =>
  new S3SdkAdapter(new S3Client({
    endpoint: `${o.useSSL ? 'https' : 'http'}://${o.endPoint}:${o.port}`,
    region: 'us-east-1',
    forcePathStyle: true,
    credentials: { accessKeyId: o.accessKey, secretAccessKey: o.secretKey },
  }));

/**
 * Prawdziwy klient ObjectClient (S3 SDK) ze zmiennych MINIO_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET/USE_SSL.
 * MINIO_ENDPOINT: `host[:port]` lub URL (schemat http/https wygrywa z MINIO_USE_SSL). Zwraca undefined,
 * gdy konfiguracja jest niekompletna (wtedy wywolujacy wybiera magazyn zastepczy).
 */
export function createMinioObjectClient(
  env: Readonly<Record<string, string | undefined>>,
  makeSdk: MinioSdkFactory = defaultSdkFactory,
): MinioObjectClient | undefined {
  const endpoint = env['MINIO_ENDPOINT']?.trim();
  const accessKey = env['MINIO_ACCESS_KEY']?.trim();
  const secretKey = env['MINIO_SECRET_KEY']?.trim();
  const bucket = env['MINIO_BUCKET']?.trim();
  if (!endpoint || !accessKey || !secretKey || !bucket) return undefined;
  const hasScheme = /^https?:\/\//.test(endpoint);
  const url = new URL(hasScheme ? endpoint : `http://${endpoint}`);
  const useSSL = hasScheme ? url.protocol === 'https:' : env['MINIO_USE_SSL'] === 'true';
  const port = url.port ? Number(url.port) : useSSL ? 443 : 80;
  return new MinioObjectClient(makeSdk({ endPoint: url.hostname, port, useSSL, accessKey, secretKey }), bucket);
}

/**
 * Fabryka BlobStore ze zmiennych srodowiskowych. Bez kompletu MINIO_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET
 * zwraca MemoryBlobStore (dev/testy).
 */
export function createBlobStoreFromEnv(
  env: Readonly<Record<string, string | undefined>>,
  now: () => Date,
  makeSdk: MinioSdkFactory = defaultSdkFactory,
): BlobStore {
  const client = createMinioObjectClient(env, makeSdk);
  return client ? new MinioBlobStore(client, now) : new MemoryBlobStore(now);
}
