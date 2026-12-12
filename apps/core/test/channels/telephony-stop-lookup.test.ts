import { describe, expect, it } from 'vitest';
import { phoneLookupHash } from '../../src/address-book/phone-lookup.js';
import type { Queryable } from '../../src/safety/counter-store.js';
import { PgRecipientResolver } from '../../src/channels/telephony/pg-resolver.js';

// K-01: STOP od kontaktu spoza pierwszych 5000 musi byc znaleziony (wczesniej skan ucinal limit).
const N = 6000;
const uuid = (i: number): string => `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
const phone = (i: number): string => `+4860${String(1000000 + i)}`;

type Row = { id: string; phone_ref: string; phone_lookup: Buffer | null } & Record<string, unknown>;

function fakeDb(rows: Row[]): { db: Queryable; scans: number[] } {
  const scans: number[] = [];
  const db: Queryable = {
    async query(text, params) {
      if (text.includes('phone_lookup = $1')) {
        const h = params?.[0] as Buffer;
        return { rows: rows.filter((r) => r.phone_lookup?.equals(h)) };
      }
      if (text.includes('phone_lookup IS NULL') && text.includes('SELECT')) {
        const after = String(params?.[0]);
        const lim = Number(params?.[1]);
        const page = rows.filter((r) => r.phone_lookup === null && r.id > after).slice(0, lim);
        scans.push(page.length);
        return { rows: page };
      }
      if (text.startsWith('UPDATE')) {
        const row = rows.find((r) => r.id === params?.[0]);
        if (row) row.phone_lookup = params?.[1] as Buffer;
        return { rows: [] };
      }
      return { rows: [] };
    },
  };
  return { db, scans };
}

const vault = { read: async (ref: string): Promise<string> => phone(Number(ref)) };

describe('PgRecipientResolver: STOP po numerze przy >5000 kontaktach', () => {
  it('kontakt z indeksem (ostatni z 6000) znaleziony zapytaniem po skrocie', async () => {
    const rows: Row[] = Array.from({ length: N }, (_, i) => ({ id: uuid(i), phone_ref: String(i), phone_lookup: phoneLookupHash(phone(i)) }));
    const { db, scans } = fakeDb(rows);
    const r = new PgRecipientResolver(db, vault);
    expect(await r.refForNumber(phone(N - 1))).toBe(uuid(N - 1));
    expect(scans).toEqual([]);
    expect(await r.refForNumber('+48 (999) 999-999')).toBeNull();
  });

  it('stary kontakt bez skrotu (ostatni z 6000) znaleziony fallbackiem i od razu zindeksowany', async () => {
    const rows: Row[] = Array.from({ length: N }, (_, i) => ({ id: uuid(i), phone_ref: String(i), phone_lookup: null }));
    const { db } = fakeDb(rows);
    const r = new PgRecipientResolver(db, vault);
    expect(await r.refForNumber(phone(N - 1))).toBe(uuid(N - 1));
    expect(rows[N - 1]!.phone_lookup).not.toBeNull();
    expect(await r.refForNumber(phone(N - 1))).toBe(uuid(N - 1));
  });
});
