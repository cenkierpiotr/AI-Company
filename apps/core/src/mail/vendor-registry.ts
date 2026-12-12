import type { Queryable } from '../safety/counter-store.js';
import type { VendorRecord } from './bec-guard.js';

export interface VendorRegistry {
  list(): Promise<VendorRecord[]>;
}

const copy = (v: VendorRecord): VendorRecord => ({
  ...v,
  domains: [...v.domains],
  approvedIbanHashes: [...v.approvedIbanHashes],
  callbackChannels: [...v.callbackChannels],
});

export class InMemoryVendorRegistry implements VendorRegistry {
  constructor(private readonly vendors: readonly VendorRecord[] = []) {}
  async list(): Promise<VendorRecord[]> {
    return this.vendors.map(copy);
  }
}

export class PgVendorRegistry implements VendorRegistry {
  constructor(private readonly db: Queryable) {}
  async list(): Promise<VendorRecord[]> {
    const r = await this.db.query('SELECT id, name, domains, approved_iban_hashes, callback_channels FROM vendors ORDER BY name, id');
    return r.rows.map((x) => ({
      id: String(x['id']),
      name: String(x['name']),
      domains: (x['domains'] as string[]).map(String),
      approvedIbanHashes: (x['approved_iban_hashes'] as string[]).map(String),
      callbackChannels: (x['callback_channels'] as string[]).map(String),
    }));
  }
}
