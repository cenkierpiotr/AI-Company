import { inflateRawSync } from 'node:zlib';

export interface ZipEntry {
  name: string;
  data: Buffer;
}

export interface UnzipLimits {
  maxEntries: number;
  maxTotalBytes: number;
  maxEntryBytes: number;
}

/** Eksport KSeF: do 10 000 faktur + _metadata.json; faktura max ok. 3 MB (z zapasem 64 MB na wpis). */
export const DEFAULT_UNZIP_LIMITS: UnzipLimits = { maxEntries: 10_001, maxTotalBytes: 4 * 1024 ** 3, maxEntryBytes: 64 * 1024 ** 2 };

const EOCD = 0x06054b50;
const CEN = 0x02014b50;
const LOC = 0x04034b50;

/** Bezpieczna nazwa wpisu: bez sciezek, bez "..", bez backslashy (ochrona przed zip-slip). */
export function isSafeEntryName(name: string): boolean {
  return name.length > 0 && name.length <= 255 && !/[\\/\0]/.test(name) && name !== '.' && name !== '..';
}

/** Minimalny czytnik ZIP (store/deflate, bez ZIP64) z limitami ochronnymi przed zip-bomb. */
export function unzip(buf: Buffer, limits: UnzipLimits = DEFAULT_UNZIP_LIMITS): ZipEntry[] {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i--) {
    if (buf.readUInt32LE(i) === EOCD) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('zip: brak katalogu centralnego');
  const count = buf.readUInt16LE(eocd + 10);
  let pos = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || pos === 0xffffffff) throw new Error('zip: ZIP64 nieobslugiwany');
  if (count > limits.maxEntries) throw new Error('zip: za duzo wpisow');
  const out: ZipEntry[] = [];
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(pos) !== CEN) throw new Error('zip: uszkodzony katalog centralny');
    const method = buf.readUInt16LE(pos + 10);
    const csize = buf.readUInt32LE(pos + 20);
    const usize = buf.readUInt32LE(pos + 24);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localOff = buf.readUInt32LE(pos + 42);
    const name = buf.toString('utf8', pos + 46, pos + 46 + nameLen);
    pos += 46 + nameLen + extraLen + commentLen;
    if (!isSafeEntryName(name)) throw new Error('zip: niebezpieczna nazwa wpisu');
    if (usize > limits.maxEntryBytes) throw new Error('zip: wpis przekracza limit rozmiaru');
    total += usize;
    if (total > limits.maxTotalBytes) throw new Error('zip: przekroczono laczny limit rozmiaru');
    if (buf.readUInt32LE(localOff) !== LOC) throw new Error('zip: uszkodzony naglowek lokalny');
    const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const raw = buf.subarray(start, start + csize);
    let data: Buffer;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) data = inflateRawSync(raw, { maxOutputLength: limits.maxEntryBytes });
    else throw new Error(`zip: nieobslugiwana metoda ${method}`);
    if (data.length !== usize) throw new Error('zip: rozmiar wpisu niezgodny z naglowkiem');
    out.push({ name, data });
  }
  return out;
}
