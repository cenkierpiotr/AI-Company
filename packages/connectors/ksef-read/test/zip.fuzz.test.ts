import { deflateRawSync } from 'node:zlib';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { isSafeEntryName, unzip, zipEntries } from '../src/index.js';

// H-05: fuzz/property czytnika ZIP. Kazde wejscie konczy sie wynikiem albo zwyklym Error (bez zawieszenia, bez wyjatkow spoza Error).
const SMALL = { maxEntries: 50, maxTotalBytes: 100_000, maxEntryBytes: 50_000 };
const RUNS = { numRuns: 300, seed: 31 };

function outcome(buf: Buffer, limits = SMALL): 'ok' | 'error' {
  try {
    const entries = unzip(buf, limits);
    for (const e of entries) {
      expect(isSafeEntryName(e.name)).toBe(true);
      expect(e.data.length).toBeLessThanOrEqual(limits.maxEntryBytes);
    }
    expect(entries.reduce((a, e) => a + e.data.length, 0)).toBeLessThanOrEqual(limits.maxTotalBytes);
    return 'ok';
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return 'error';
  }
}

const safeName = fc.stringMatching(/^[A-Za-z0-9_][A-Za-z0-9_.-]{0,30}$/).filter(isSafeEntryName);
const entries = fc.uniqueArray(fc.record({ name: safeName, data: fc.uint8Array({ maxLength: 300 }).map((u) => Buffer.from(u)) }), { selector: (e) => e.name, maxLength: 8 });

describe('unzip: fuzz', () => {
  it('round-trip: poprawne archiwa (store i deflate) wracaja bez zmian', () => {
    fc.assert(
      fc.property(entries, fc.boolean(), (list, store) => {
        const out = unzip(zipEntries(list, store), SMALL);
        expect(out.map((e) => [e.name, e.data.toString('hex')])).toEqual(list.map((e) => [e.name, e.data.toString('hex')]));
      }),
      RUNS,
    );
  });

  it('zip-slip: nazwa ze slashem, backslashem, NUL lub ".." zawsze odrzucona', () => {
    const evil = fc.oneof(
      fc.tuple(fc.string({ maxLength: 8 }), fc.constantFrom('/', '\\', '\0'), fc.string({ maxLength: 8 })).map(([a, s, b]) => a + s + b),
      fc.constantFrom('..', '.', '', '../x', '..\\x', '/etc/passwd', 'a/../../b', 'C:\\x'),
      fc.string({ minLength: 256, maxLength: 300 }),
    );
    fc.assert(
      fc.property(evil, fc.boolean(), (name, store) => {
        expect(isSafeEntryName(name)).toBe(false);
        // zipEntries moze odmowic budowy lub zbudowac archiwum; czytnik w obu przypadkach nie zwraca niebezpiecznej nazwy
        let zip: Buffer;
        try {
          zip = zipEntries([{ name, data: Buffer.from('x') }], store);
        } catch {
          return;
        }
        expect(() => unzip(zip, SMALL)).toThrow(/nazwa|katalog|naglowek/);
      }),
      RUNS,
    );
  });

  it('ucieta paczka (kazdy prefiks) nigdy nie zwraca wyniku ani nie rzuca czegos innego niz Error', () => {
    fc.assert(
      fc.property(entries, fc.boolean(), fc.nat(), (list, store, cut) => {
        fc.pre(list.length > 0);
        const zip = zipEntries(list, store);
        const prefix = zip.subarray(0, cut % zip.length); // zawsze krotsza niz pelna
        expect(outcome(prefix)).toBe('error');
      }),
      RUNS,
    );
  });

  it('bity odwrocone w losowych miejscach: zawsze wynik lub Error, limity zachowane', () => {
    fc.assert(
      fc.property(entries, fc.boolean(), fc.array(fc.tuple(fc.nat(), fc.integer({ min: 0, max: 255 })), { maxLength: 6 }), (list, store, muts) => {
        const zip = Buffer.from(zipEntries(list, store));
        for (const [pos, val] of muts) if (zip.length > 0) zip[pos % zip.length] = val;
        outcome(zip);
      }),
      RUNS,
    );
  });

  it('calkowicie losowe bajty (takze z podrzuconym EOCD) nie zawieszaja ani nie wyrzucaja innych wyjatkow', () => {
    const eocd = Buffer.from([0x50, 0x4b, 0x05, 0x06]);
    fc.assert(
      fc.property(fc.uint8Array({ maxLength: 200 }), fc.uint8Array({ maxLength: 18 }), (a, b) => {
        outcome(Buffer.from(a));
        outcome(Buffer.concat([Buffer.from(a), eocd, Buffer.from(b)]));
      }),
      RUNS,
    );
  });

  it('zip-bomb: naglowek klamie o rozmiarze lub deflate rozdyma sie ponad limit', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1_000, max: 3_000_000 }), fc.integer({ min: 0, max: 0xffffffff }), (size, lie) => {
        const data = Buffer.alloc(size, 0x61);
        const honest = zipEntries([{ name: 'a.xml', data }], false);
        // limit wpisu mniejszy od rozmiaru: odrzucone
        expect(() => unzip(honest, { ...SMALL, maxEntryBytes: size - 1, maxTotalBytes: size * 2 })).toThrow();
        // nadpisany usize w katalogu centralnym (offset 24 w CEN) niezgodny z trescia
        const forged = Buffer.from(honest);
        const cen = forged.lastIndexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
        forged.writeUInt32LE(lie, cen + 24);
        const lim = { maxEntries: 5, maxTotalBytes: 10_000_000, maxEntryBytes: 4_000_000 };
        if (lie !== size) expect(() => unzip(forged, lim)).toThrow();
      }),
      { numRuns: 40, seed: 31 },
    );
  });

  it('bomba deflate z klamliwym malym usize nie alokuje ponad maxEntryBytes', () => {
    const big = deflateRawSync(Buffer.alloc(20_000_000, 0));
    const zip = zipEntries([{ name: 'a.xml', data: Buffer.from('x') }], true);
    // podmien dane lokalne i naglowki na deflate z wielkim wyjsciem, usize = 10
    const name = Buffer.from('a.xml');
    const loc = Buffer.alloc(30);
    loc.writeUInt32LE(0x04034b50, 0);
    loc.writeUInt16LE(8, 8);
    loc.writeUInt32LE(big.length, 18);
    loc.writeUInt32LE(10, 22);
    loc.writeUInt16LE(name.length, 26);
    const cen = Buffer.alloc(46);
    cen.writeUInt32LE(0x02014b50, 0);
    cen.writeUInt16LE(8, 10);
    cen.writeUInt32LE(big.length, 20);
    cen.writeUInt32LE(10, 24);
    cen.writeUInt16LE(name.length, 28);
    cen.writeUInt32LE(0, 42);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    eocd.writeUInt16LE(1, 8);
    eocd.writeUInt16LE(1, 10);
    const cdOff = 30 + name.length + big.length;
    eocd.writeUInt32LE(cen.length + name.length, 12);
    eocd.writeUInt32LE(cdOff, 16);
    const forged = Buffer.concat([loc, name, big, cen, name, eocd]);
    expect(zip.length).toBeGreaterThan(0);
    expect(() => unzip(forged, { maxEntries: 5, maxTotalBytes: 1000, maxEntryBytes: 1000 })).toThrow();
  });
});
