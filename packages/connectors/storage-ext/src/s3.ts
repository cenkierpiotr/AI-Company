import { createHash } from 'node:crypto';
import type { FileStat, FileStorePort } from './types.js';

/**
 * S3 (kompatybilne z AWS): https://docs.aws.amazon.com/AmazonS3/latest/API/ (odczyt 2026-12-12).
 * Sygnatura SigV4 (AWS4-HMAC-SHA256, naglowek x-amz-content-sha256) jest liczona wewnatrz
 * @aws-sdk/client-s3. SDK jest WSTRZYKIWANE przez waski interfejs S3ClientLike, wiec backend
 * jest testowany bez sieci (wzorzec z packages/storage/src/minio-adapter.ts, ADR-0013).
 */

/** Glowy obiektu S3; sha256 trzymana w user-metadata (x-amz-meta-sha256). */
export interface S3Head {
  size: number;
  contentType: string | undefined;
  lastModified: Date;
  sha256: string | undefined;
}

/** Waski ksztalt klienta S3 uzywany przez backend (pozwala testowac bez sieci). */
export interface S3ClientLike {
  putObject(bucket: string, key: string, bytes: Uint8Array, meta: { contentType: string | undefined; sha256: string }): Promise<void>;
  /** undefined, gdy obiekt nie istnieje (NoSuchKey / 404). */
  getObject(bucket: string, key: string): Promise<Uint8Array | undefined>;
  headObject(bucket: string, key: string): Promise<S3Head | undefined>;
  deleteObject(bucket: string, key: string): Promise<void>;
  listObjects(bucket: string, prefix: string): Promise<string[]>;
}

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export interface S3Options {
  client: S3ClientLike;
  bucket: string;
}

/**
 * Backend "głupi": `put` zawsze zapisuje (meta: contentType + sha256 w user-metadata).
 * Idempotencja i zasada "nie nadpisujemy" realizowana jest w StorageExtConnector
 * (porównanie SHA-256), aby reguła była jednobozyskowa dla S3/SFTP/WebDAV
 * (wzorzec CalendarConnector z packages/connectors/calendar).
 */
export class S3Backend implements FileStorePort {
  constructor(private readonly o: S3Options) {}

  async put(key: string, bytes: Uint8Array, meta?: { contentType?: string; sha256?: string }): Promise<void> {
    const sha = meta?.sha256 ?? sha256Hex(bytes);
    await this.o.client.putObject(this.o.bucket, key, bytes, { contentType: meta?.contentType, sha256: sha });
  }

  async get(key: string) {
    const bytes = await this.o.client.getObject(this.o.bucket, key);
    if (!bytes) return undefined;
    const stat = await this.o.client.headObject(this.o.bucket, key);
    return {
      bytes,
      meta: { ...(stat?.contentType ? { contentType: stat.contentType } : {}), ...(stat?.sha256 ? { sha256: stat.sha256 } : {}) },
      taint: 'untrusted' as const,
    };
  }

  async head(key: string): Promise<FileStat | undefined> {
    const st = await this.o.client.headObject(this.o.bucket, key);
    if (!st) return undefined;
    return { key, size: st.size, ...(st.contentType ? { contentType: st.contentType } : {}), lastModified: st.lastModified };
  }

  async list(prefix?: string): Promise<string[]> {
    return [...(await this.o.client.listObjects(this.o.bucket, prefix ?? ''))].sort();
  }

  async delete(key: string): Promise<void> {
    await this.o.client.deleteObject(this.o.bucket, key);
  }
}

const isNotFound = (e: unknown): boolean => {
  const x = e as { code?: string; name?: string; $metadata?: { httpStatusCode?: number } };
  const code = x.code ?? x.name;
  return code === 'NotFound' || code === 'NoSuchKey' || code === 'NoSuchObject' || x.$metadata?.httpStatusCode === 404;
};

/**
 * Adapter S3ClientLike nad @aws-sdk/client-s3. SDK jest ładowane leniwie (import('...')),
 * wiec build i testy nie wymagaja zainstalowania biblioteki; typy sa luze (unknown), bo
 * wersja pakietu w store moze sie roznic od tej w package.json (Z1 robi install).
 */
export class AwsS3Client implements S3ClientLike {
  constructor(
    private readonly sdk: { send: (cmd: unknown) => Promise<unknown> },
    private readonly bucket: string,
  ) {}

  async putObject(_bucket: string, key: string, bytes: Uint8Array, meta: { contentType: string | undefined; sha256: string }): Promise<void> {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      PutObjectCommand: new (input: Record<string, unknown>) => object;
    };
    await this.sdk.send(new mod.PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: bytes,
      Metadata: { sha256: meta.sha256 },
      ...(meta.contentType ? { ContentType: meta.contentType } : {}),
    }));
  }

  async getObject(_bucket: string, key: string): Promise<Uint8Array | undefined> {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      GetObjectCommand: new (input: Record<string, unknown>) => object;
    };
    try {
      const r = (await this.sdk.send(new mod.GetObjectCommand({ Bucket: this.bucket, Key: key }))) as { Body?: AsyncIterable<Uint8Array> | undefined };
      if (!r.Body) return undefined;
      const chunks: Uint8Array[] = [];
      for await (const c of r.Body) chunks.push(c);
      return Buffer.concat(chunks.map((c) => Buffer.from(c)));
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  }

  async headObject(_bucket: string, key: string): Promise<S3Head | undefined> {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      HeadObjectCommand: new (input: Record<string, unknown>) => object;
    };
    try {
      const r = (await this.sdk.send(new mod.HeadObjectCommand({ Bucket: this.bucket, Key: key }))) as {
        ContentLength?: number;
        ContentType?: string;
        LastModified?: Date;
        Metadata?: Record<string, string>;
      };
      return {
        size: r.ContentLength ?? 0,
        contentType: r.ContentType,
        lastModified: r.LastModified ?? new Date(0),
        sha256: r.Metadata?.['sha256'],
      };
    } catch (e) {
      if (isNotFound(e)) return undefined;
      throw e;
    }
  }

  async deleteObject(_bucket: string, key: string): Promise<void> {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      DeleteObjectCommand: new (input: Record<string, unknown>) => object;
    };
    await this.sdk.send(new mod.DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async listObjects(_bucket: string, prefix: string): Promise<string[]> {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      ListObjectsV2Command: new (input: Record<string, unknown>) => object;
    };
    const out: string[] = [];
    let token: string | undefined;
    do {
      const r = (await this.sdk.send(new mod.ListObjectsV2Command({ Bucket: this.bucket, Prefix: prefix, ContinuationToken: token }))) as {
        Contents?: Array<{ Key?: string }>;
        IsTruncated?: boolean;
        NextContinuationToken?: string;
      };
      for (const o of r.Contents ?? []) if (o.Key) out.push(o.Key);
      token = r.IsTruncated ? r.NextContinuationToken : undefined;
    } while (token);
    return out;
  }
}

/** Faza S3ClientLike z @aws-sdk/client-s3; load pozwala wstrzyknac modul w testach. */
export async function createS3Client(
  cfg: { endpoint?: string; region: string; accessKey: string; secretKey: string; bucket: string },
  load: (c: typeof cfg) => Promise<S3ClientLike> = async (c) => {
    const mod = await import('@aws-sdk/client-s3' as string) as unknown as {
      S3Client: new (o: { region: string; endpoint?: string; forcePathStyle?: boolean; credentials?: { accessKeyId: string; secretAccessKey: string } }) => {
        send: (cmd: object) => Promise<unknown>;
      };
    };
    const sdk = new mod.S3Client({
      region: c.region,
      ...(c.endpoint ? { endpoint: c.endpoint, forcePathStyle: true } : {}),
      credentials: { accessKeyId: c.accessKey, secretAccessKey: c.secretKey },
    });
    return new AwsS3Client({ send: (cmd: unknown) => sdk.send(cmd as object) }, c.bucket);
  },
): Promise<S3ClientLike> {
  return load(cfg);
}
