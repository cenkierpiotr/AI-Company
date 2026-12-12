import { describe, expect, it } from 'vitest';
import { InMemoryVendorRegistry, PgVendorRegistry } from '../../src/mail/vendor-registry.js';

const v = { id: 'a', name: 'Acme', domains: ['acme.pl'], approvedIbanHashes: ['ab12'], callbackChannels: ['+48123'] };

describe('InMemoryVendorRegistry', () => {
  it('list zwraca kopie', async () => {
    const r = new InMemoryVendorRegistry([v]);
    const l = await r.list();
    l[0]!.domains.push('x.pl');
    expect((await r.list())[0]!.domains).toEqual(['acme.pl']);
  });
});

describe('PgVendorRegistry', () => {
  it('mapuje wiersze na VendorRecord', async () => {
    const db = { query: async () => ({ rows: [{ id: 'a', name: 'Acme', domains: ['acme.pl'], approved_iban_hashes: ['ab12'], callback_channels: ['+48123'] }] }) };
    expect(await new PgVendorRegistry(db).list()).toEqual([v]);
  });
});
