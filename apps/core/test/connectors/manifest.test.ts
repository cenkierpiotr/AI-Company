import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { assertMode, isConnectorEnabled, ModeViolationError, type ConnectorManifest } from '@acos/connector-sdk';
import { CONNECTOR_FLAGS, CONNECTOR_FLAG_BY_PACKAGE, isConnectorFlagOn } from '../../src/module-flags.js';
import { connectorPackages, loadConnectorManifests, loadEnabledConnectorManifests } from '../../src/connectors/registry.js';

const ROOT = resolve(__dirname, '../../../..');

describe('manifesty konektorow (Z1)', { timeout: 60000 }, () => {
  it('kazdy pakiet z rejestru eksportuje poprawny manifest', async () => {
    const all = await loadConnectorManifests();
    expect(all.length).toBe(connectorPackages().length + 2);
    for (const m of all) {
      expect(m.key, m.flag).toMatch(/^[a-z][a-z0-9-]*$/);
      expect(['in', 'out', 'both']).toContain(m.direction);
      expect(m.flag).toMatch(/^ACOS_[A-Z0-9_]+_ENABLED$/);
      expect(m.modes.length).toBeGreaterThan(0);
      expect(m.processes.length).toBeGreaterThan(0);
      expect(m.apiVersion.length).toBeGreaterThan(0);
      expect(m.docs).toMatch(/^docs\/connectors\/[a-z0-9-]+\.md$/);
    }
  });

  it('klucze i flagi sa unikalne, a tabela flag w module-flags zgadza sie z manifestami', async () => {
    const all = await loadConnectorManifests();
    expect(new Set(all.map((m) => m.key)).size).toBe(all.length);
    expect(new Set(all.map((m) => m.flag)).size).toBe(all.length);
    expect([...all.map((m) => m.flag)].sort()).toEqual([...CONNECTOR_FLAGS].sort());
    expect(Object.keys(CONNECTOR_FLAG_BY_PACKAGE).sort()).toEqual([...connectorPackages()].sort());
  });

  it('flagi z manifestow sa domyslnie wylaczone (tylko "1" wlacza)', async () => {
    const all = await loadConnectorManifests();
    for (const m of all) {
      expect(isConnectorEnabled(m, {})).toBe(false);
      expect(isConnectorEnabled(m, { [m.flag]: 'true' })).toBe(false);
      expect(isConnectorEnabled(m, { [m.flag]: '1' })).toBe(true);
      expect(isConnectorFlagOn({}, m.flag)).toBe(false);
    }
    expect(await loadEnabledConnectorManifests({})).toEqual([]);
  });

  it('wlaczona flaga laduje tylko ten manifest', async () => {
    const got = await loadEnabledConnectorManifests({ ACOS_VIES_ENABLED: '1', ACOS_SMS_GATEWAY_ENABLED: '1' });
    expect(got.map((m) => m.key).sort()).toEqual(['sms-gateway', 'vies']);
  });

  it('kazdy proces z manifestu istnieje w katalogu processes/', async () => {
    for (const m of await loadConnectorManifests()) {
      for (const p of m.processes) expect(existsSync(resolve(ROOT, 'processes', `${p}.yaml`)), `${m.key}: ${p}`).toBe(true);
    }
  });

  it('dokumentacja kazdego konektora istnieje', async () => {
    for (const m of await loadConnectorManifests()) {
      expect(() => readFileSync(resolve(ROOT, m.docs), 'utf8'), m.docs).not.toThrow();
    }
  });

  it('zaden konektor nie dziala w trybie execute bez bramki decyzji', async () => {
    const all: ConnectorManifest[] = await loadConnectorManifests();
    for (const m of all) {
      if (m.direction === 'in') {
        expect(m.modes, m.key).toEqual(expect.not.arrayContaining(['execute']));
        expect(() => assertMode('in', 'execute')).toThrow(ModeViolationError);
        continue;
      }
      // out/both: execute zawsze za bramka executeAllowed (fail closed).
      expect(() => assertMode('out', 'execute', {}), m.key).toThrow(ModeViolationError);
      expect(() => assertMode('out', 'execute', { executeAllowed: false }), m.key).toThrow(ModeViolationError);
    }
  });
});
