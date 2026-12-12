import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createMcpServer } from '../../src/mcp/index.js';
import { DOMAIN_QUERY_DEFS, DOMAIN_QUERY_NAMES, InMemoryP2pReadModel, buildP2pNamedQueries } from '../../src/p2p/domain-queries.js';
import { AGENT, makeHarness, type Harness } from '../mcp/helpers.js';

const NIP_HASH = 'a'.repeat(64);
const INVOICE = { id: 'inv-1', number: 'FV/1/2026', vendorName: 'ACME Sp. z o.o.', currency: 'PLN', grossMinor: 12300, dueDate: '2026-12-31', status: 'ingested', taint: 'internal' };

let h: Harness;
let read: InMemoryP2pReadModel;
let client: Client;
let close: () => Promise<void>;

async function call(name: string, params: Record<string, unknown>) {
  const r = (await client.callTool({ name: 'query_domain', arguments: { name, params } })) as { isError?: boolean; content: { text: string }[] };
  return { isError: r.isError === true, body: JSON.parse(r.content[0]!.text) as Record<string, unknown> };
}

beforeEach(async () => {
  h = await makeHarness();
  read = new InMemoryP2pReadModel();
  read.invoices = [INVOICE, { ...INVOICE, id: 'inv-2' }];
  read.vendors.set(NIP_HASH, { nipHash: NIP_HASH, status: 'ok', reasons: [], mpp: false, checkedAt: '2026-12-01T10:00:00Z' });
  const server = createMcpServer({ ...h.deps, namedQueries: buildP2pNamedQueries(read) }, { agentId: AGENT });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  client = new Client({ name: 'test', version: '0.0.0' });
  await client.connect(b);
  close = async () => {
    await client.close();
    await server.close();
  };
});
afterEach(async () => {
  await close();
  await h.close();
});

describe('domain queries P2P', () => {
  it('rejestr ma dokladnie 5 zapytan tylko do odczytu, idempotentnych, bez zatwierdzen', () => {
    expect([...DOMAIN_QUERY_NAMES].sort()).toEqual(['get_invoice', 'get_match', 'get_payment_draft', 'get_vendor_check', 'list_open_invoices']);
    for (const d of DOMAIN_QUERY_DEFS) expect(d).toMatchObject({ readOnly: true, idempotent: true, requiresApproval: false, compensatedBy: null });
  });

  it('katalog w migracji 0080 jest zgodny z rejestrem w kodzie', () => {
    const sql = readFileSync(resolve(__dirname, '../../../../packages/db/migrations/0080_domain_queries.sql'), 'utf8');
    const names = [...sql.matchAll(/^\s+\('([a-z_]+)', '/gm)].map((m) => m[1]);
    expect([...names].sort()).toEqual([...DOMAIN_QUERY_NAMES].sort());
  });

  it('get_invoice zwraca wiersz z taint_source systemowym', async () => {
    const r = await call('get_invoice', { invoiceId: 'inv-1' });
    expect(r.isError).toBe(false);
    expect(r.body['rows']).toEqual([INVOICE]);
    expect(r.body['taint_source']).toBe('system:db.invoices');
  });

  it('list_open_invoices respektuje limit', async () => {
    const r = await call('list_open_invoices', { limit: 1 });
    expect((r.body['rows'] as unknown[]).length).toBe(1);
  });

  it('get_vendor_check po hashu NIP; surowy NIP odrzucony przez schemat wejscia', async () => {
    expect((await call('get_vendor_check', { nipHash: NIP_HASH })).body['rows']).toHaveLength(1);
    const bad = await call('get_vendor_check', { nipHash: '5252248481' });
    expect(bad.isError).toBe(true);
    expect(bad.body['code']).toBe('VALIDATION_FAILED');
  });

  it('brak danych daje pusta liste, nieznane zapytanie i dodatkowe parametry sa odrzucone', async () => {
    expect((await call('get_match', { invoiceId: 'nie-ma' })).body['rows']).toEqual([]);
    expect((await call('get_invoice', { invoiceId: 'inv-1', extra: 1 })).isError).toBe(true);
    const unk = await call('execute_safe_sql', {});
    expect(unk.isError).toBe(true);
    expect(unk.body['code']).toBe('VALIDATION_FAILED');
  });

  it('pole spoza schematu wyjscia (numer rachunku) nie opuszcza zapytania', async () => {
    read.invoices = [{ ...INVOICE, bankAccount: 'PL61109010140000071219812874' }];
    const r = await call('get_invoice', { invoiceId: 'inv-1' });
    expect(JSON.stringify(r.body)).not.toContain('PL61109010140000071219812874');
  });
});
