import { describe, expect, it } from 'vitest';
import { InMemorySecretStore } from '@acos/crypto';
import { ensureAuditKey } from '../../src/audit/ensure-key.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';

// Atrapa puli: tylko zapytanie o glowe lancucha audytu.
const poolWithSeq = (seq: number | null) => ({
  query: async (text: string) => {
    if (!text.includes('audit_head')) throw new Error(`nieoczekiwane zapytanie: ${text}`);
    return { rows: seq === null ? [] : [{ seq }] };
  },
});

describe('ensureAuditKey', () => {
  it('tworzy klucz gdy go brak i lancuch jest pusty, nie nadpisuje istniejacego', async () => {
    const s = new InMemorySecretStore();
    const pool = poolWithSeq(0);
    expect(await ensureAuditKey(s, pool)).toBe('created');
    const k1 = await s.get(AUDIT_KEY_NAME);
    expect(k1.length).toBe(32);
    expect(await ensureAuditKey(s, pool)).toBe('existing');
    expect((await s.get(AUDIT_KEY_NAME)).equals(k1)).toBe(true);
  });

  it('brak wiersza audit_head traktuje jak pusty lancuch', async () => {
    const s = new InMemorySecretStore();
    expect(await ensureAuditKey(s, poolWithSeq(null))).toBe('created');
  });

  it('odmawia utworzenia klucza gdy lancuch audytu jest niepusty (fail-closed, instrukcja odtworzenia KEK)', async () => {
    const s = new InMemorySecretStore();
    await expect(ensureAuditKey(s, poolWithSeq(42))).rejects.toThrow(/KEK/);
    await expect(s.get(AUDIT_KEY_NAME)).rejects.toMatchObject({ code: 'SECRET_NOT_FOUND' });
  });

  it('istniejacy klucz przy niepustym lancuchu jest w porzadku', async () => {
    const s = new InMemorySecretStore();
    await ensureAuditKey(s, poolWithSeq(0));
    expect(await ensureAuditKey(s, poolWithSeq(42))).toBe('existing');
  });
});

describe('ensureKek', () => {
  it('tworzy kek-1 raz; przy niepustym subject_keys i braku KEK-a odmawia', async () => {
    const { InMemorySecretStore } = await import('@acos/crypto');
    const { ensureKek } = await import('../../src/audit/ensure-key.js');
    const empty = { query: async () => ({ rows: [{ n: 0 }] }) };
    const full = { query: async () => ({ rows: [{ n: 3 }] }) };
    const s = new InMemorySecretStore();
    expect(await ensureKek(s, empty)).toBe('created');
    expect((await s.get('kek-1')).length).toBe(32);
    expect(await ensureKek(s, full)).toBe('existing');
    await expect(ensureKek(new InMemorySecretStore(), full)).rejects.toThrow(/subject_keys/);
  });
});
