import { describe, expect, it } from 'vitest';
import { PgPermissionSource, parseManifestPermissions } from '../../src/teams/permission-source.js';

const P = 'cccccccc-cccc-4ccc-8ccc-000000000001';

function db(rows: Record<string, unknown>[]) {
  const calls: Array<{ text: string; params?: unknown[] }> = [];
  return { calls, query: async (text: string, params?: unknown[]) => (calls.push({ text, ...(params ? { params } : {}) }), { rows }) };
}

describe('PgPermissionSource', () => {
  it('czlowiek: uprawnienia z najnowszej karty stanowiskowej', async () => {
    const d = db([{ kind: 'human', card_permissions: ['read', 'write'], spec_yaml: null }]);
    const r = await new PgPermissionSource(d).of(P);
    expect(r).toEqual({ permissions: ['read', 'write'] });
    expect(d.calls[0]?.params).toEqual([P]);
  });
  it('agent: gorny limit z manifestu (spec_yaml)', async () => {
    const d = db([{ kind: 'agent', card_permissions: ['read', 'write', 'deploy'], spec_yaml: 'name: a\npermissions:\n  - read\n  - write\n' }]);
    expect(await new PgPermissionSource(d).of(P)).toEqual({ permissions: ['read', 'write', 'deploy'], manifestPermissions: ['read', 'write'] });
  });
  it('agent bez manifestu lub bez sekcji: manifestPermissions pusty (fail closed)', async () => {
    const d = db([{ kind: 'agent', card_permissions: ['read'], spec_yaml: null }]);
    expect(await new PgPermissionSource(d).of(P)).toEqual({ permissions: ['read'], manifestPermissions: [] });
  });
  it('nieznana osoba lub brak karty: brak uprawnien', async () => {
    expect(await new PgPermissionSource(db([])).of(P)).toEqual({ permissions: [] });
    expect(await new PgPermissionSource(db([{ kind: 'human', card_permissions: null, spec_yaml: null }])).of(P)).toEqual({ permissions: [] });
  });
});

describe('parseManifestPermissions', () => {
  it('lista blokowa, inline i brak', () => {
    expect(parseManifestPermissions('permissions:\n  - a\n  - "b"\nother: 1')).toEqual(['a', 'b']);
    expect(parseManifestPermissions('permissions: [a, b]')).toEqual(['a', 'b']);
    expect(parseManifestPermissions('x: 1')).toEqual([]);
    expect(parseManifestPermissions(null)).toEqual([]);
  });
});
