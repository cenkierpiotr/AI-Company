import { describe, expect, it } from 'vitest';
import {
  InMemoryAiRegister,
  agentActivationCheck,
  aiSystemLinkCheck,
} from '../../src/compliance/ai-register.js';

// M1-T13: każdy agent i skill musi wskazywać pozycję rejestru ai_systems.
const AGENT = '22222222-2222-4222-8222-222222222222';
const SYSTEM_ID = '33333333-3333-4333-8333-333333333333';

function makeRegister() {
  const reg = new InMemoryAiRegister();
  reg.seedSystem(SYSTEM_ID);
  return reg;
}

describe('aiSystemLinkCheck (czysta funkcja)', () => {
  it('agent bez pozycji rejestru: AI_SYSTEM_NOT_REGISTERED', () => {
    const r = aiSystemLinkCheck({ agentId: AGENT, systemId: null });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('AI_SYSTEM_NOT_REGISTERED');
  });

  it('agent z pozycją rejestru przechodzi', () => {
    const r = aiSystemLinkCheck({ agentId: AGENT, systemId: SYSTEM_ID });
    expect(r.ok).toBe(true);
    expect(r.error).toBeUndefined();
  });
});

describe('agentActivationCheck (walidacja aktywacji)', () => {
  it('aktywacja agenta bez wpisu w ai_systems jest odrzucana', async () => {
    const reg = makeRegister();
    const r = await agentActivationCheck(reg, { agentId: AGENT, systemId: null });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('AI_SYSTEM_NOT_REGISTERED');
    expect(reg.updates).toBe(0);
  });

  it('aktywacja agenta z istniejącą pozycją rejestru przechodzi i zapisuje system_id', async () => {
    const reg = makeRegister();
    const r = await agentActivationCheck(reg, { agentId: AGENT, systemId: SYSTEM_ID });
    expect(r.ok).toBe(true);
    expect(await reg.linkedSystem(AGENT)).toBe(SYSTEM_ID);
  });

  it('aktywacja z system_id nieznanym w rejestrze jest odrzucana', async () => {
    const reg = makeRegister();
    const r = await agentActivationCheck(reg, { agentId: AGENT, systemId: '99999999-9999-4999-8999-999999999999' });
    expect(r.ok).toBe(false);
    expect(r.error?.code).toBe('NOT_FOUND');
    expect(reg.updates).toBe(0);
  });

  it('odmowa zawiera podpowiedź o rejestrze zgodności', async () => {
    const reg = makeRegister();
    const r = await agentActivationCheck(reg, { agentId: AGENT, systemId: null });
    expect(r.error?.fix_hint).toMatch(/ai_systems|rejestr/i);
  });
});
