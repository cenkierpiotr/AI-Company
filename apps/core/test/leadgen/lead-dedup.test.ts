import { describe, expect, it } from 'vitest';
import { InMemoryLeadStore, dedupKey } from '../../src/leadgen/leads.js';

const key = Buffer.from('k'.repeat(32));

describe('dedup leadow', () => {
  it('ten sam adres (wielkosc liter, alias +tag) daje ten sam dedup_key, inny klucz inny', () => {
    expect(dedupKey(key, 'A+x@B.pl')).toBe(dedupKey(key, 'a@b.pl'));
    expect(dedupKey(key, 'a@b.pl')).not.toBe(dedupKey(key, 'c@b.pl'));
    expect(dedupKey(key, 'a@b.pl')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('drugi lead o tym samym kluczu nie powstaje, zwraca istniejacy; taint zawsze untrusted', () => {
    const store = new InMemoryLeadStore(key);
    const now = new Date('2026-12-02T10:00:00Z');
    const a = store.ingest({ sourceCode: 'ceidg', email: 'a@b.pl', retentionDays: 90, now });
    const b = store.ingest({ sourceCode: 'inne', email: 'A+z@b.pl', retentionDays: 30, now });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.lead.id).toBe(a.lead.id);
    expect(a.lead.taint).toBe('untrusted');
    expect(a.lead.expiresAt).toEqual(new Date('2027-03-02T10:00:00Z'));
    expect(store.count()).toBe(1);
  });
});
