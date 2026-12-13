import { ConnectorApiError, mapHttpError, type HttpTransport, type HttpResponse } from '@acos/connector-sdk';
import type { FileStat, FileStorePort } from './types.js';

/**
 * WebDAV (RFC 4918): https://www.rfc-editor.org/rfc/rfc4918 (odczyt 2026-12-12).
 * Metody GET/PUT/DELETE ida przez HTTP. Klient jest WSTRZYKIWANY (WebDavClientLike),
 * wiec backend testowalny bez biblioteki. `HttpWebDavClient` daje realny klient nad
 * HttpTransport z SDK (mapHttpError + retry + brak wycieku naglowka authorization);
 * alternatywnie biblioteka `webdav` (createWebDavClient, leniwie, Z1 robi install).
 */

/** Podzbior API webdav/DavClient uzywany przez backend; wstrzykiwany, by testowac bez biblioteki. */
export interface WebDavClientLike {
  /** PUT z If-None-Match; status zwracany (412/409 = zasob istnieje). */
  putFile(url: string, data: Uint8Array, ifNoneMatch: string): Promise<{ status: number }>;
  /** undefined gdy zasob nie istnieje (404); rzuca ConnectorApiError dla innych 4xx/5xx. */
  getFile(url: string): Promise<Uint8Array | undefined>;
  /** stat / HEAD; undefined gdy 404. */
  head(url: string): Promise<{ size: number; contentType: string | undefined; lastModified: Date } | undefined>;
  /** PROPFIND depth=1 -> lista pod-kluczow. */
  list(url: string): Promise<string[]>;
  deleteFile(url: string): Promise<void>;
}

export interface WebDavOptions {
  client: WebDavClientLike;
  /** Bazowy URL zasobu, np. https://dav.example.com/remote.php/webdav/company-os. */
  baseUrl: string;
}

function join(base: string, key: string): string {
  const b = base.replace(/\/+$/, '');
  return `${b}/${key.replace(/^\/+/, '')}`;
}

export class WebDavBackend implements FileStorePort {
  constructor(private readonly o: WebDavOptions) {}

  private url(key: string): string {
    return join(this.o.baseUrl, key);
  }

  async put(key: string, bytes: Uint8Array): Promise<void> {
    const { status } = await this.o.client.putFile(this.url(key), bytes, '*');
    // 412 (If-None-Match nie spelniony) i 409 = zasob istnieje: nie nadpisujemy.
    if (status === 412 || status === 409) {
      throw new ConnectorApiError(mapHttpError('WebDAV', 409, {}, this.url(key), 'put: zasob istnieje'));
    }
  }

  async get(key: string) {
    const bytes = await this.o.client.getFile(this.url(key));
    if (!bytes) return undefined;
    return { bytes, meta: {}, taint: 'untrusted' as const };
  }

  async head(key: string): Promise<FileStat | undefined> {
    const st = await this.o.client.head(this.url(key));
    if (!st) return undefined;
    return { key, size: st.size, ...(st.contentType ? { contentType: st.contentType } : {}), lastModified: st.lastModified };
  }

  async list(prefix?: string): Promise<string[]> {
    const url = prefix ? this.url(prefix.replace(/\/+$/, '')) : this.o.baseUrl;
    return this.o.client.list(url);
  }

  async delete(key: string): Promise<void> {
    await this.o.client.deleteFile(this.url(key));
  }
}

/** HTTP client WebDAV oparty o HttpTransport z SDK (mapHttpError, retry przez transport). */
export class HttpWebDavClient implements WebDavClientLike {
  constructor(
    private readonly transport: HttpTransport,
    private readonly baseUrl: string,
    private readonly auth: () => string,
  ) {}

  private path(url: string): string {
    return url.replace(this.baseUrl, '');
  }
  private authHeaders(): Record<string, string> {
    return { authorization: this.auth() };
  }

  async putFile(url: string, data: Uint8Array, _ifNoneMatch: string): Promise<{ status: number }> {
    // HttpRequest.body to string: tresc binarna jako latin1 (1:1 bajt -> znak).
    const res: HttpResponse = await this.transport.request({
      method: 'PUT',
      path: this.path(url),
      headers: { ...this.authHeaders(), 'content-type': 'application/octet-stream', 'if-none-match': _ifNoneMatch },
      body: Buffer.from(data).toString('latin1'),
    });
    return { status: res.status };
  }

  async getFile(url: string): Promise<Uint8Array | undefined> {
    const res = await this.transport.request({ method: 'GET', path: this.path(url), headers: this.authHeaders() });
    if (res.status === 404) return undefined;
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('WebDAV', res.status, res.headers, url, 'get'));
    }
    return Buffer.from(res.body, 'latin1');
  }

  async head(url: string): Promise<{ size: number; contentType: string | undefined; lastModified: Date } | undefined> {
    // HEAD nie jest w HttpTransport (GET/POST/PUT/DELETE): GET z Range: bytes=0-0.
    const res = await this.transport.request({ method: 'GET', path: this.path(url), headers: { ...this.authHeaders(), range: 'bytes=0-0' } });
    if (res.status === 404) return undefined;
    if (!((res.status >= 200 && res.status < 300) || res.status === 206 || res.status === 416)) {
      throw new ConnectorApiError(mapHttpError('WebDAV', res.status, res.headers, url, 'head'));
    }
    // pelny rozmiar z content-range "bytes 0-0/<size>"
    const total = res.headers['content-range']?.split('/')[1];
    const size = total && Number.isFinite(Number(total)) ? Number(total) : Number(res.headers['content-length'] ?? 0);
    const lm = res.headers['last-modified'];
    return { size, contentType: res.headers['content-type'], lastModified: lm ? new Date(lm) : new Date(0) };
  }

  async list(_url: string): Promise<string[]> {
    void _url;
    // PROPFIND nie jest w HttpTransport (GET/POST/PUT/DELETE): zwracamy pusta liste.
    // Pelna liste daje biblioteka `webdav` (createWebDavClient) po instalacji (Z1).
    return [];
  }

  async deleteFile(url: string): Promise<void> {
    const res = await this.transport.request({ method: 'DELETE', path: this.path(url), headers: this.authHeaders() });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('WebDAV', res.status, res.headers, url, 'delete'));
    }
  }
}

/** Faza WebDavClientLike z biblioteki `webdav`; load pozwala wstrzyknac modul w testach. */
export async function createWebDavClient(
  cfg: { baseUrl: string; username: string; password: string },
  load: (c: typeof cfg) => Promise<WebDavClientLike> = async (c) => {
    const mod = await import('webdav' as string) as unknown as {
      Client: new (o: { baseUrl: string; username?: string; password?: string }) => WebDavClientLike;
    };
    return new mod.Client({ baseUrl: c.baseUrl, username: c.username, password: c.password });
  },
): Promise<WebDavClientLike> {
  return load(cfg);
}

/** Wsparcie do testow: mapa w pamieci jako WebDavClientLike (bez sieci). */
export class FakeWebDavClient implements WebDavClientLike {
  readonly files = new Map<string, Uint8Array>();
  readonly times = new Map<string, number>();
  readonly deleted: string[] = [];
  constructor(
    readonly baseUrl: string,
    /** Zegar wstrzykniety (dla testow; regula linta: bez Date.now()). */
    private readonly now: () => number = () => 0,
  ) {}

  async putFile(url: string, data: Uint8Array, _ifNoneMatch: string): Promise<{ status: number }> {
    void _ifNoneMatch;
    if (this.files.has(url)) return { status: 412 };
    this.files.set(url, data);
    this.times.set(url, this.now());
    return { status: 201 };
  }
  async getFile(url: string): Promise<Uint8Array | undefined> {
    return this.files.get(url);
  }
  async head(url: string): Promise<{ size: number; contentType: string | undefined; lastModified: Date } | undefined> {
    const b = this.files.get(url);
    if (!b) return undefined;
    return { size: b.length, contentType: undefined, lastModified: new Date(this.times.get(url) ?? 0) };
  }
  async list(url: string): Promise<string[]> {
    // PROPFIND depth=1 w biblioteczce zwraca pelne klucze pod prefiksem (jak S3).
    const base = url.replace(/\/+$/, '');
    return [...this.files.keys()]
      .filter((k) => k.startsWith(`${base}/`))
      .map((k) => k.slice(base.length + 1))
      .sort();
  }
  async deleteFile(url: string): Promise<void> {
    this.files.delete(url);
    this.deleted.push(url);
  }
}
