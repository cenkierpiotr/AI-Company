// K23: konektor magazynu plikow S3/SFTP/WebDAV. Status: zbudowany wg dokumentacji,
// niezweryfikowany na zywo (brak kont testowych). Kierunek `out` wg SDK (`Connector`
// nie ma "both"; manifest opisuje semantyke in/out w polu direction). Odczyt (get/head/list)
// dziala w kazdym trybie; `put` wymaga min. draft; `delete` tylko w execute z bramka
// executeAllowed (akceptacja czlowieka). Idempotencja w jednym miejscu (tu).
import { createHash } from 'node:crypto';
import { assertMode, ModeViolationError, type Connector, type ConnectorMode, type ModeGates } from '@acos/connector-sdk';
import type { FileMeta, FileStat, FileStorePort, TaintedContent } from './types.js';

export * from './types.js';
export { connectorManifest, API_VERSION, DOCS_URL } from './manifest.js';
export { S3Backend, createS3Client, AwsS3Client, sha256Hex, type S3ClientLike, type S3Head, type S3Options } from './s3.js';
export { SftpBackend, createSftpClient, FakeSftpClient, isSftpNotFound, type SftpClientLike, type SftpStat, type SftpOptions } from './sftp.js';
export { WebDavBackend, createWebDavClient, HttpWebDavClient, FakeWebDavClient, type WebDavClientLike, type WebDavOptions } from './webdav.js';

export function fileKey(key: string, bytes: Uint8Array, meta?: FileMeta): string {
  const sha = meta?.sha256 ?? createHash('sha256').update(bytes).digest('hex');
  return `${key}|${sha}`;
}

// Klucze magazynu: bez wiodacego /, bez segmentow . i .., do 1024 znakow (limit klucza S3).
// To plus laczenie z baza w backendach zabezpiecza przed path-traversal w SFTP/WebDAV.
const KEY_RE = /^(?!\/)[^\0]{1,1024}$/;
const SEGMENT_RE = /(^|\/)\.\.?(\/|$)/;

export function checkKey(key: string): void {
  if (!KEY_RE.test(key) || SEGMENT_RE.test(key)) {
    throw new Error('niepoprawny klucz pliku: bez wiodacego /, bez . i .., do 1024 znakow');
  }
}

export interface StorageExtOptions {
  backend: FileStorePort;
  /** Nazwa dostawcy w polu name: storage-ext-s3, storage-ext-sftp, storage-ext-webdav. */
  provider?: string;
  mode?: ConnectorMode;
  gates?: ModeGates;
  /** Zegar (jedna prawda o czasie, jak bank-exec); w testach FakeClock. */
  now?: () => Date;
}

/**
 * Konektor `out` (kierunek SDK; odczyt plikow to tez "wyjscie" do systemow plikow
 * partnerskich). Bramy:
 * - get/head/list: kazdy tryb (draft, read, execute).
 * - put: draft lub execute (read nie zapisuje).
 * - delete: tylko execute z bramka executeAllowed (akceptacja czlowieka; plan:
 *   "delete tylko za akceptacja").
 *
 * Konstruktor w trybie execute warto ciagnac z tracą bramka (fail closed).
 *
 * Idempotencja ("dwa razy to samo = jeden skutek"): rejestr wykonanych zapisow po
 * fileKey (key + SHA-256) + sprawdzenie istniejacego pliku (robi zapis restarcie
 * rejestru idempotentnym). Zasada "nie nadpisujemy": istniejacy plik o innej tresci
 * = odmowa (jak w BlobStore w packages/storage).
 */
export class StorageExtConnector implements Connector, FileStorePort {
  readonly name: string;
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  private readonly done = new Map<string, void>();

  constructor(private readonly o: StorageExtOptions) {
    this.name = o.provider ?? 'storage-ext';
    this.mode = o.mode ?? 'draft';
    if (this.mode === 'execute') assertMode('out', this.mode, o.gates);
    if (this.mode === 'read') {
      // read w SDK jest zastrzezone dla "in"; dla magazynu plikow traktujemy je jako
      // "tylko odczyt", egzekwowane w put/delete
    }
  }

  async put(key: string, bytes: Uint8Array, meta?: FileMeta): Promise<void> {
    checkKey(key);
    this.requireWrite('put');
    const k = fileKey(key, bytes, meta);
    if (this.done.has(k)) return; // to samo wywolanie drugi raz: no-op
    // istniejacy plik: porownanie tresci (SHA-256); ta sama = jeden skutek, inna = odmowa
    const existing = await this.o.backend.get(key);
    if (existing) {
      const curSha = createHash('sha256').update(existing.bytes).digest('hex');
      const newSha = meta?.sha256 ?? createHash('sha256').update(bytes).digest('hex');
      if (curSha === newSha) {
        this.done.set(k, undefined);
        return;
      }
      throw new ModeViolationError(`put: plik "${key}" istnieje z inna trescia (nie nadpisujemy, zapisz pod nowym kluczem)`);
    }
    await this.o.backend.put(key, bytes, meta);
    this.done.set(k, undefined);
  }

  async get(key: string): Promise<TaintedContent | undefined> {
    checkKey(key);
    return this.o.backend.get(key);
  }

  async head(key: string): Promise<FileStat | undefined> {
    checkKey(key);
    return this.o.backend.head(key);
  }

  async list(prefix?: string): Promise<string[]> {
    const p = prefix ? prefix.replace(/\/+$/, '') : '';
    if (p) checkKey(p);
    return this.o.backend.list(prefix);
  }

  async delete(key: string): Promise<void> {
    checkKey(key);
    this.requireExecute('delete');
    await this.o.backend.delete(key);
  }

  private requireWrite(what: string): void {
    if (this.mode === 'read') throw new ModeViolationError(`${what} wymaga trybu draft lub execute`);
  }

  private requireExecute(what: string): void {
    if (this.mode !== 'execute') {
      throw new ModeViolationError(`${what} wymaga trybu execute (akceptacja czlowieka)`);
    }
    assertMode('out', this.mode, this.o.gates);
  }
}

/** Atrapa w pamieci (bez sieci): do testow i jako przyklad implementacji portu. */
export class FakeStorageExtConnector implements Connector, FileStorePort {
  readonly name = 'storage-ext';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly files = new Map<string, Uint8Array>();
  readonly calls: Array<{ op: string; key: string }> = [];
  constructor(readonly now: () => Date = () => new Date(0)) {}

  async put(key: string, bytes: Uint8Array, _meta?: FileMeta): Promise<void> {
    void _meta;
    checkKey(key);
    this.calls.push({ op: 'put', key });
    this.files.set(key, bytes);
  }

  async get(key: string): Promise<TaintedContent | undefined> {
    const b = this.files.get(key);
    if (!b) return undefined;
    return { bytes: b, meta: {}, taint: 'untrusted' };
  }

  async head(key: string): Promise<FileStat | undefined> {
    const b = this.files.get(key);
    if (!b) return undefined;
    return { key, size: b.length, lastModified: this.now() };
  }

  async list(prefix?: string): Promise<string[]> {
    const p = prefix ?? '';
    return [...this.files.keys()].filter((k) => k.startsWith(p)).sort();
  }

  async delete(key: string): Promise<void> {
    this.calls.push({ op: 'delete', key });
    this.files.delete(key);
  }
}
