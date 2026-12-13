import type { FileStat, FileStorePort } from './types.js';

/**
 * SFTP (RFC 4254/4257): https://www.ietf.org/rfc/rfc4254 (odczyt 2026-12-12).
 * Klient `ssh2-sftp-client` jest WSTRZYKIWANY przez waski interfejs SftpClientLike,
 * wiec backend testowalny bez biblioteki (Z1 robi install). Idempotencja i zasada
 * "nie nadpisujemy" w warstwie StorageExtConnector; tu tylko operacje na plikach.
 */

export interface SftpStat {
  size: number;
  isFile: boolean;
  mtimeMs: number;
}

/** Podzbior API ssh2-sftp-client (Client) uzywany przez backend. */
export interface SftpClientLike {
  putFile(remotePath: string, data: Uint8Array): Promise<void>;
  readFile(remotePath: string): Promise<Uint8Array>;
  stat(remotePath: string): Promise<SftpStat>;
  /** Lista nazw w katalogu (bez "." i ".."). */
  readdir(remotePath: string): Promise<string[]>;
  deleteFile(remotePath: string): Promise<void>;
}

export interface SftpOptions {
  client: SftpClientLike;
  /** Prefix katalogu w ktorym operujemy (np. "/srv/acos"). */
  base: string;
}

function join(base: string, key: string): string {
  const b = base.replace(/\/+$/, '');
  return `${b}/${key.replace(/^\/+/, '')}`;
}

export function isSftpNotFound(e: unknown): boolean {
  const x = e as { code?: number | string; message?: string };
  const msg = (x.message ?? '').toLowerCase();
  return x.code === 2 || /no such file|enoent|not found/.test(msg);
}

export class SftpBackend implements FileStorePort {
  constructor(private readonly o: SftpOptions) {}

  private path(key: string): string {
    return join(this.o.base, key);
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    await this.o.client.putFile(this.path(key), bytes);
  }

  async get(key: string) {
    let bytes: Uint8Array;
    try {
      bytes = await this.o.client.readFile(this.path(key));
    } catch (e) {
      if (isSftpNotFound(e)) return undefined;
      throw e;
    }
    return { bytes, meta: {}, taint: 'untrusted' as const };
  }

  async head(key: string): Promise<FileStat | undefined> {
    let st: SftpStat;
    try {
      st = await this.o.client.stat(this.path(key));
    } catch (e) {
      if (isSftpNotFound(e)) return undefined;
      throw e;
    }
    if (!st.isFile) return undefined;
    return { key, size: st.size, lastModified: new Date(st.mtimeMs) };
  }

  /**
   * Rekursywne przechodzenie po drzewie plikow: dla prefiksu `p` zwraca klucze
   * wzgledem bazy (np. "2026/faktura-a.pdf"). Klient ssh2-sftp-client nie ma listowania
   * rekursywnego, wiec rekurencja jest w backendzie (odpowiednik listKeys w S3).
   */
  async list(prefix?: string): Promise<string[]> {
    const p = prefix?.replace(/\/+$/, '') ?? '';
    const out: string[] = [];
    await this.walk(p ? this.path(p) : this.o.base, out);
    const keys = p ? out.filter((k) => k.startsWith(p)) : out;
    return [...new Set(keys)].sort();
  }

  private async walk(absDir: string, acc: string[]): Promise<void> {
    let names: string[];
    try {
      names = await this.o.client.readdir(absDir);
    } catch (e) {
      if (isSftpNotFound(e)) return;
      throw e;
    }
    const baseLen = this.o.base.replace(/\/+$/, '').length + 1;
    for (const n of names) {
      const abs = `${absDir}/${n}`;
      const rel = abs.slice(baseLen);
      let st: SftpStat | undefined;
      try {
        st = await this.o.client.stat(abs);
      } catch (e) {
        if (isSftpNotFound(e)) continue;
        throw e;
      }
      if (st?.isFile) acc.push(rel);
      else if (st) await this.walk(abs, acc);
    }
  }

  async delete(key: string): Promise<void> {
    await this.o.client.deleteFile(this.path(key));
  }
}

/** Faza SftpClientLike z ssh2-sftp-client; load pozwala wstrzyknac modul w testach. */
export async function createSftpClient(
  cfg: { host: string; port: number; username: string; password?: string; privateKeys?: Buffer[] },
  load: (c: typeof cfg) => Promise<SftpClientLike> = async (c) => {
    const mod = await import('ssh2-sftp-client' as string) as unknown as {
      Client: new (o: {
        host: string;
        port?: number;
        username: string;
        password?: string;
        private?: Buffer[];
      }) => SftpClientLike;
    };
    return new mod.Client({
      host: c.host,
      port: c.port,
      username: c.username,
      ...(c.password ? { password: c.password } : {}),
      ...(c.privateKeys ? { private: c.privateKeys } : {}),
    });
  },
): Promise<SftpClientLike> {
  return load(cfg);
}

/**
 * Wsparcie do testow: mapa w pamieci jako SftpClientLike (bez sieci).
 * Drobne drzewo: plikow w Mapie pod kluczem abs (z baza), foldery dedykowane jako
 * "folder". readdir zwraca nazwy pierwszego segmentu w danym folderze (jak w FS).
 */
export class FakeSftpClient implements SftpClientLike {
  readonly files = new Map<string, Uint8Array>();
  readonly dirs = new Map<string, boolean>();
  readonly times = new Map<string, number>();
  readonly deleted: string[] = [];
  constructor(
    readonly base: string,
    /** Zegar wstrzykniety (fyi testy; regula linta: bez Date.now()). */
    private readonly now: () => number = () => 0,
  ) {}

  private p(k: string): string {
    return join(this.base, k);
  }

  async putFile(path: string, data: Uint8Array): Promise<void> {
    this.files.set(path, data);
    this.times.set(path, this.now());
    // rejestrujemy katalogi-rodzice, by walk (readdir) mial co odwolac (jak w FS)
    const rel = path.replace(this.base.replace(/\/+$/, ''), '').replace(/^\/+/, '');
    const parts = rel.split('/').slice(0, -1); // bez samej nazwy pliku
    for (let i = 0; i < parts.length; i++) {
      const dir = `${this.base}/${parts.slice(0, i + 1).join('/')}`;
      this.dirs.set(dir, true);
    }
  }

  async readFile(path: string): Promise<Uint8Array> {
    const b = this.files.get(path);
    if (!b) throw sftpErr('No such file');
    return b;
  }

  async stat(path: string): Promise<SftpStat> {
    const b = this.files.get(path);
    if (b) return { size: b.length, isFile: true, mtimeMs: this.times.get(path) ?? 0 };
    // katalog: jakikolwiek plik ma ten katalog jako prefix
    const dir = path.replace(/\/+$/, '');
    for (const k of this.files.keys()) {
      if (k.startsWith(`${dir}/`)) return { size: 0, isFile: false, mtimeMs: 0 };
    }
    throw sftpErr('No such file');
  }

  async readdir(path: string): Promise<string[]> {
    const dir = path.replace(/\/+$/, '');
    const out = new Set<string>();
    // pliki: pierwszy segment pod bieżącym katalogiem
    for (const k of this.files.keys()) {
      if (k.startsWith(`${dir}/`)) {
        const rest = k.slice(dir.length + 1).split('/')[0];
        if (rest) out.add(rest);
      }
    }
    // jawnie utworzone katalogi
    for (const d of this.dirs.keys()) {
      if (d.startsWith(`${dir}/`)) {
        const rest = d.slice(dir.length + 1).split('/')[0];
        if (rest) out.add(rest);
      }
    }
    return [...out].sort();
  }

  async deleteFile(path: string): Promise<void> {
    this.files.delete(path);
    this.deleted.push(path);
  }
}

function sftpErr(msg: string): Error & { code?: number } {
  const e = new Error(msg) as Error & { code?: number };
  e.code = 2;
  return e;
}
