import { createPrivateKey, privateDecrypt, constants, type KeyObject } from 'node:crypto';
import { deflateRawSync } from 'node:zlib';
import type { HttpRequest, HttpResponse } from '@acos/connector-sdk';
import { aesCbcEncrypt, sha256Base64 } from './export-crypto.js';
import { KSEF_RATE_LIMITS, SlidingWindowLimiter, type RateGroup } from './rate-limiter.js';

const CRC_TABLE = ((): Uint32Array => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(b: Buffer): number {
  let c = 0xffffffff;
  for (const x of b) c = (CRC_TABLE[(c ^ x) & 0xff] as number) ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** Zapis ZIP (deflate) na potrzeby fake servera i testow. */
export function zipEntries(entries: readonly { name: string; data: Buffer }[], store = false): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let off = 0;
  for (const e of entries) {
    const name = Buffer.from(e.name, 'utf8');
    const body = store ? e.data : deflateRawSync(e.data);
    const crc = crc32(e.data);
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0);
    h.writeUInt16LE(20, 4);
    h.writeUInt16LE(store ? 0 : 8, 8);
    h.writeUInt32LE(crc, 14);
    h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(e.data.length, 22);
    h.writeUInt16LE(name.length, 26);
    locals.push(h, name, body);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0);
    c.writeUInt16LE(20, 4);
    c.writeUInt16LE(20, 6);
    c.writeUInt16LE(store ? 0 : 8, 10);
    c.writeUInt32LE(crc, 16);
    c.writeUInt32LE(body.length, 20);
    c.writeUInt32LE(e.data.length, 24);
    c.writeUInt16LE(name.length, 28);
    c.writeUInt32LE(off, 42);
    central.push(c, name);
    off += 30 + name.length + body.length;
  }
  const cd = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, end]);
}

export interface FakeExportInvoice {
  ksefNumber: string;
  xml: string;
  /** ISO-8601 UTC daty trwalego zapisu (do filtrowania i ciec). */
  permanentStorageDate: string;
}

export interface FakeExportOptions {
  /** Liczba odpowiedzi 100 przed 200 w statusie eksportu. */
  pollsBeforeDone?: number;
  /** Max faktur w jednej paczce (powyzej: isTruncated + lastPermanentStorageDate). */
  maxInvoicesPerPackage?: number;
  /** Rozmiar czesci paczki w bajtach (zaszyfrowanej fragmentacji nie dzielimy, dzielimy ZIP przed szyfrowaniem). */
  partSize?: number;
  /** Zegar (ms); gdy podany, fake egzekwuje limity KSeF (20/h itd.) i zwraca 429 + Retry-After. */
  nowMs?: () => number;
  /** Ile bajtow zepsuc w pierwszej czesci (test integralnosci). */
  corruptFirstPart?: boolean;
}

/** Sztuczny serwer eksportu paczek KSeF 2.0 (bez sieci, z prawdziwym RSA-OAEP i AES-256-CBC). */
export class FakeKsefExportServer {
  readonly requests: { method: string; path: string; body?: string }[] = [];
  readonly downloads: string[] = [];
  private readonly key: KeyObject;
  private readonly exportsById = new Map<string, { polls: number; parts: Buffer[]; pkg: Record<string, unknown> }>();
  private readonly limiter: SlidingWindowLimiter | null;
  private seq = 0;
  private authed = false;

  constructor(
    privateKey: KeyObject | string,
    private readonly invoices: readonly FakeExportInvoice[],
    private readonly opts: FakeExportOptions = {},
  ) {
    this.key = typeof privateKey === 'string' ? createPrivateKey(privateKey) : privateKey;
    this.limiter = opts.nowMs ? new SlidingWindowLimiter({ nowMs: opts.nowMs, sleep: async () => undefined, limits: KSEF_RATE_LIMITS }) : null;
  }

  private json(status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse {
    return { status, headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(body) };
  }

  private limit(group: RateGroup): HttpResponse | null {
    if (!this.limiter) return null;
    const w = this.limiter.waitMs(group);
    if (w > 0) {
      const secs = Math.ceil(w / 1000);
      this.limiter.block(group, secs);
      return this.json(429, { status: { code: 429, description: 'Too Many Requests' } }, { 'retry-after': String(secs) });
    }
    void this.limiter.acquire(group);
    return null;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    this.requests.push({ method: req.method, path: req.path, ...(req.body ? { body: req.body } : {}) });
    const p = req.path;
    if (req.method === 'POST' && p === '/auth/challenge') return this.json(200, { challenge: '00000000-0000-4000-8000-0000000000c1', timestampMs: 1 });
    if (req.method === 'POST' && p === '/auth/ksef-token') {
      return this.json(200, { referenceNumber: '00000000-0000-4000-8000-000000000001', authenticationToken: { token: 'authn' } });
    }
    if (req.method === 'GET' && p.startsWith('/auth/')) return this.json(200, { status: { code: 200 } });
    if (req.method === 'POST' && p === '/auth/token/redeem') {
      this.authed = true;
      return this.json(200, {
        accessToken: { token: 'access', validUntil: '2099-01-01T00:00:00.000Z' },
        refreshToken: { token: 'refresh', validUntil: '2099-01-08T00:00:00.000Z' },
      });
    }
    if (!this.authed || !req.headers?.['authorization']) return this.json(401, { status: { code: 401 } });
    if (req.method === 'POST' && p === '/invoices/exports') return this.create(req);
    const m = /^\/invoices\/exports\/([0-9A-Za-z-]{36})$/.exec(p);
    if (req.method === 'GET' && m) return this.status(m[1] as string);
    return this.json(404, { status: { code: 404 } });
  }

  private create(req: HttpRequest): HttpResponse {
    const limited = this.limit('invoiceExport');
    if (limited) return limited;
    const body = JSON.parse(req.body ?? '{}') as {
      encryption: { encryptedSymmetricKey: string; initializationVector: string };
      filters: { dateRange: { from: string; to?: string } };
    };
    const symKey = privateDecrypt(
      { key: this.key, padding: constants.RSA_PKCS1_OAEP_PADDING, oaepHash: 'sha256' },
      Buffer.from(body.encryption.encryptedSymmetricKey, 'base64'),
    );
    const iv = Buffer.from(body.encryption.initializationVector, 'base64');
    if (symKey.length !== 32 || iv.length !== 16) return this.json(400, { status: { code: 21405 } });
    const from = Date.parse(body.filters.dateRange.from);
    const to = body.filters.dateRange.to ? Date.parse(body.filters.dateRange.to) : Number.POSITIVE_INFINITY;
    const inRange = this.invoices
      .filter((i) => Date.parse(i.permanentStorageDate) >= from && Date.parse(i.permanentStorageDate) < to)
      .sort((a, b) => Date.parse(a.permanentStorageDate) - Date.parse(b.permanentStorageDate));
    const cap = this.opts.maxInvoicesPerPackage ?? 10_000;
    const picked = inRange.slice(0, cap);
    const truncated = inRange.length > cap;
    const zip = zipEntries([
      { name: '_metadata.json', data: Buffer.from(JSON.stringify({ invoices: picked.map((i) => ({ ksefNumber: i.ksefNumber })) })) },
      ...picked.map((i) => ({ name: `${i.ksefNumber}.xml`, data: Buffer.from(i.xml, 'utf8') })),
    ]);
    const size = this.opts.partSize ?? 50 * 1024 ** 2;
    const parts: Buffer[] = [];
    const meta: Record<string, unknown>[] = [];
    for (let o = 0, n = 1; o < zip.length; o += size, n++) {
      const plain = zip.subarray(o, o + size);
      let enc = aesCbcEncrypt(symKey, iv, plain);
      const encHash = sha256Base64(enc);
      if (this.opts.corruptFirstPart && n === 1) enc = Buffer.concat([Buffer.from([enc[0] === 0 ? 1 : 0]), enc.subarray(1)]);
      parts.push(enc);
      meta.push({
        ordinalNumber: n,
        partName: `part-${n}.zip.aes`,
        method: 'GET',
        url: `https://ksef-api-storage.ksef.mf.gov.pl/fake/${this.seq}/part-${n}.zip.aes`,
        partSize: plain.length,
        partHash: sha256Base64(plain),
        encryptedPartSize: enc.length,
        encryptedPartHash: encHash,
        expirationDate: '2099-01-01T00:00:00.000Z',
      });
    }
    const last = picked[picked.length - 1];
    const id = `20261202-EH-${String(++this.seq).padStart(10, '0')}-00000000AA-00`;
    this.exportsById.set(id, {
      polls: 0,
      parts,
      pkg: {
        invoiceCount: picked.length,
        size: zip.length,
        isTruncated: truncated,
        compressionType: 'Zip',
        parts: meta,
        ...(truncated && last ? { lastPermanentStorageDate: last.permanentStorageDate } : {}),
      },
    });
    return this.json(201, { referenceNumber: id });
  }

  private status(id: string): HttpResponse {
    const limited = this.limit('invoiceExportStatus');
    if (limited) return limited;
    const e = this.exportsById.get(id);
    if (!e) return this.json(404, { status: { code: 404 } });
    if (e.polls++ < (this.opts.pollsBeforeDone ?? 0)) return this.json(200, { status: { code: 100, description: 'w toku' } });
    return this.json(200, { status: { code: 200, description: 'ok' }, package: e.pkg });
  }

  /** Odpowiednik pobrania czesci z podpisanego URL magazynu (bez tokenu). */
  readonly download = async (url: string): Promise<Buffer> => {
    this.downloads.push(url);
    for (const e of this.exportsById.values()) {
      const parts = e.pkg['parts'] as { url: string }[];
      const i = parts.findIndex((x) => x.url === url);
      if (i >= 0) return e.parts[i] as Buffer;
    }
    throw new Error('404 czesc paczki');
  };
}
