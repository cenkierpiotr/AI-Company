import { describe, expect, it } from 'vitest';
import { assertContiguous, checksum, listMigrationFiles } from '../src/index.js';

describe('kolejność migracji', () => {
  it('pliki w repo mają poprawne nazwy, a 0000 istnieje', () => {
    const files = listMigrationFiles();
    expect(files[0]).toBe('0000_init.sql');
  });

  it('numeracja ciągła od 0000', () => {
    expect(() => assertContiguous(['0000_a.sql', '0001_b.sql'])).not.toThrow();
  });

  it('luka lub brak 0000 jest błędem, chyba że allowGaps', () => {
    expect(() => assertContiguous(['0000_a.sql', '0002_b.sql'])).toThrow(/luka/);
    expect(() => assertContiguous(['0001_a.sql'])).toThrow(/0000/);
    expect(() => assertContiguous(['0000_a.sql', '0000_b.sql'])).toThrow(/duplikat/);
    expect(() => assertContiguous(['0000_a.sql', '0002_b.sql'], { allowGaps: true })).not.toThrow();
  });

  it('checksum jest stabilnym sha256', () => {
    expect(checksum('a')).toBe('ca978112ca1bbdcafac231b39a23dc4da786eff8147c4e72b9807785afee48bb');
  });
});
