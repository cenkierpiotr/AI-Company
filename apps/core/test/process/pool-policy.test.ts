import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ProcessCatalog, agentIdFromName } from '../../src/control-plane/catalog.js';
import { buildServicePoolPolicy, poolDecision } from '../../src/process/pool-policy.js';

const catalog = ProcessCatalog.fromDir(resolve(__dirname, '../../../../processes'));

describe('polityka puli agenta serwisowego (P1-F)', () => {
  it('brak polityki = pula zamknieta', () => {
    expect(poolDecision(undefined, 'x', agentIdFromName('a')).allowed).toBe(false);
  });

  it('domyslna allowlista z katalogu nie zawiera procesow z krokiem approval ani hr-recruitment', () => {
    const def = catalog.poolDefaultNames();
    expect(def).not.toContain('hr-recruitment');
    expect(def).not.toContain('order-to-cash');
    for (const n of def) expect(catalog.get(n)?.hasApproval).toBe(false);
    for (const n of catalog.names()) if (catalog.get(n)?.hasApproval) expect(def).not.toContain(n);
  });

  it('proces z allowlisty przechodzi, spoza allowlisty dostaje powod', () => {
    const p = buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: 'proces-a, proces-b' }, ['domyslny']);
    expect(poolDecision(p, 'proces-a', agentIdFromName('any')).allowed).toBe(true);
    const d = poolDecision(p, 'domyslny', agentIdFromName('any'));
    expect(d.allowed).toBe(false);
    expect(d.allowed === false && d.reason).toContain('allowlista');
  });

  it('nieustawiona zmienna = domyslna lista, pusta zmienna = nic', () => {
    expect(poolDecision(buildServicePoolPolicy({}, ['d']), 'd', agentIdFromName('x')).allowed).toBe(true);
    expect(poolDecision(buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: '' }, ['d']), 'd', agentIdFromName('x')).allowed).toBe(false);
  });

  it('hr-recruiter zawsze poza pula, nawet gdy proces jest na allowliscie; env dodaje kolejnych', () => {
    const p = buildServicePoolPolicy({ ACOS_POOL_PROCESS_ALLOWLIST: 'hr-recruitment', ACOS_POOL_AGENT_DENYLIST: 'inny-agent' }, []);
    expect(poolDecision(p, 'hr-recruitment', agentIdFromName('hr-recruiter')).allowed).toBe(false);
    expect(poolDecision(p, 'hr-recruitment', agentIdFromName('inny-agent')).allowed).toBe(false);
    expect(poolDecision(p, 'hr-recruitment', agentIdFromName('hr-onboarding-agent')).allowed).toBe(true);
  });
});
