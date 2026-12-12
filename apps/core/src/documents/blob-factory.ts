import { EncryptedBlobStore, MemoryBlobStore, MinioBlobStore, createMinioObjectClient, type BlobStore, type MinioSdkFactory } from '@acos/storage';
import type { SubjectKeys } from '@acos/crypto';
import { BlobStoreAdapter } from './blob-adapter.js';
import { usePersistentStores } from '../db-runtime.js';

// W22: fabryka magazynu blobow dokumentow z env. MinIO gdy MINIO_ENDPOINT (komplet MINIO_*), inaczej pamiec
// procesu z ostrzezeniem (dane znikna po restarcie) WYLACZNIE w dev; w trybie trwalym (produkcja) brak MinIO = odmowa startu,
// bo metadane dokumentow sa w Postgresie i po restarcie wskazywalyby na nieistniejace bloby (opt-out: ACOS_ALLOW_MEMORY_BLOBS=1). Gdy podano klucze, blob jest szyfrowany kopertowo (DEK per blob).

export interface BlobFactoryDeps {
  env: Readonly<Record<string, string | undefined>>;
  now: () => Date;
  logger: { warn(msg: string): void; error(msg: string): void };
  /** Klucze szyfrowania; bez nich magazyn nie jest opakowany EncryptedBlobStore. */
  keys?: SubjectKeys;
  /** Tylko testy: podmiana klienta SDK. */
  makeSdk?: MinioSdkFactory;
}

export function createDocumentBlobStore(d: BlobFactoryDeps): { store: BlobStore; backend: 'minio' | 'memory'; encrypted: boolean } {
  const client = d.env['MINIO_ENDPOINT']?.trim() ? createMinioObjectClient(d.env, d.makeSdk) : undefined;
  let inner: BlobStore;
  let backend: 'minio' | 'memory';
  if (client) {
    client.ensureBucket().catch((e: unknown) => d.logger.error(`blob: nie mozna przygotowac kosza MinIO: ${e instanceof Error ? e.message : String(e)}`));
    inner = new MinioBlobStore(client, d.now);
    backend = 'minio';
  } else {
    if (usePersistentStores(d.env) && d.env['ACOS_ALLOW_MEMORY_BLOBS'] !== '1') {
      throw new Error('Tryb trwaly (produkcja) wymaga magazynu blobow MinIO: ustaw MINIO_ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET (profil Compose docs). Pamiec procesu tylko w dev albo z jawnym ACOS_ALLOW_MEMORY_BLOBS=1.');
    }
    d.logger.warn('blob: brak kompletnej konfiguracji MINIO_* (ENDPOINT/ACCESS_KEY/SECRET_KEY/BUCKET); uzywam MemoryBlobStore, dokumenty znikna po restarcie.');
    inner = new MemoryBlobStore(d.now);
    backend = 'memory';
  }
  const store = d.keys ? new EncryptedBlobStore(inner, d.keys) : inner;
  return { store, backend, encrypted: d.keys !== undefined };
}

/** BlobPort dla podpisow i pism nad fabryka (szyfrowany magazyn: rozmiar head dotyczy szyfrogramu). */
export function createDocumentBlobAdapter(d: BlobFactoryDeps): BlobStoreAdapter {
  const { store, encrypted } = createDocumentBlobStore(d);
  return new BlobStoreAdapter(store, encrypted ? { verifySize: false } : {});
}
