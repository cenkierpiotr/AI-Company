import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { InMemoryAgentActivation } from '../../src/ai-hr/activation.js';
import { PgAgentActivation } from '../../src/agent-identity/activation-pg.js';
import { AiHrService, HIRE_INTENT, intentIdFor } from '../../src/ai-hr/service.js';
import { InMemoryRoleDraftStore } from '../../src/ai-hr/store.js';
import { agentUuidFor } from '../../src/agent-identity/seed.js';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

const ADMIN = { kind: 'human' as const, id: 'admin-1' };
const INTERVIEW = {
  roleName: 'Specjalista ds. zakupów materiałowych',
  department: 'zakupy',
  purpose: 'Porównywanie ofert i weryfikacja dostawców dla zamówień materiałowych',
  suppliers: ['Dostawcy materiałów', 'Dział produkcji'],
  inputs: ['Zapotrzebowanie', 'Oferty dostawców'],
  process: ['Porównanie ofert', 'Weryfikacja dostawcy', 'Przygotowanie zamówienia'],
  outputs: ['Zamówienie zakupu'],
  customers: ['Dział produkcji'],
  ownerRef: 'Kierownik zakupów',
};

async function setup(opts: { registered: boolean; seeded?: boolean; autoAccredit?: (draftId: string, actorId: string) => Promise<{ status: string; granted: string[] }> }) {
  const activation = new InMemoryAgentActivation();
  const audit = new FakeAuditSink();
  const decisions = new Map<string, { intentId: string; type: string; status: string }>();
  const svc = new AiHrService({
    clock: new FakeClock(new Date('2026-12-06T10:00:00Z')),
    store: new InMemoryRoleDraftStore(),
    inbox: new FakeInboxSink(),
    audit,
    approvals: { get: async (id) => decisions.get(id) ?? null },
    hirePort: { hire: async () => ({ identityId: 'identity-1', created: true }) },
    activation,
    ...(opts.autoAccredit ? { autoAccredit: opts.autoAccredit } : {}),
  });
  const { draft } = await svc.submitInterview(INTERVIEW, ADMIN);
  if (opts.seeded !== false) activation.seed(draft.id, { aiSystemId: opts.registered });
  await svc.requestHire(draft.id, {}, ADMIN);
  decisions.set('a1', { intentId: intentIdFor(draft.id), type: HIRE_INTENT, status: 'approved_draft' });
  return { svc, draft, activation, audit };
}

describe('AI HR: aktywacja agenta po zatwierdzeniu', () => {
  it('zatrudniony agent z wpisem rejestru dostaje status active, audyt, powtorka idempotentna', async () => {
    const { svc, draft, activation, audit } = await setup({ registered: true });
    expect(activation.statusOf(draft.id)).toBe('inactive');
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(activation.statusOf(draft.id)).toBe('active');
    expect(audit.entries.filter((e) => e.action === 'ai_hr.agent_activated')).toHaveLength(1);
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(audit.entries.filter((e) => e.action === 'ai_hr.agent_activated')).toHaveLength(1);
  });

  it('bez ai_system_id wpis rejestru AI powstaje przy aktywacji, agent staje sie active', async () => {
    const { svc, draft, activation, audit } = await setup({ registered: false });
    expect(activation.hasRegisterEntry(draft.id)).toBe(false);
    const r = await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(r.draft.status).toBe('hired');
    expect(activation.statusOf(draft.id)).toBe('active');
    expect(activation.hasRegisterEntry(draft.id)).toBe(true);
    expect(audit.entries.filter((e) => e.action === 'ai_hr.agent_activated')).toHaveLength(1);
    expect(audit.entries.some((e) => e.action === 'ai_hr.agent_activation_blocked')).toBe(false);
  });

  it('brak wiersza agents: blocked_no_agent', async () => {
    const { svc, draft, audit } = await setup({ registered: true, seeded: false });
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(audit.entries.find((e) => e.action === 'ai_hr.agent_activation_blocked')?.meta).toMatchObject({ result: 'blocked_no_agent' });
  });
});

describe('AI HR: auto-akredytacja po aktywacji', () => {
  it('po aktywacji wola auto-akredytacje z id zatwierdzajacego; powtorka tez (idempotencja po stronie wywolywanego)', async () => {
    const calls: string[] = [];
    const { svc, draft } = await setup({ registered: true, autoAccredit: async (_d, a) => { calls.push(a); return { status: 'ok', granted: [] }; } });
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(calls).toEqual(['admin-1', 'admin-1']);
  });

  it('blad auto-akredytacji nie psuje zatrudnienia, trafia do audytu', async () => {
    const { svc, draft, audit } = await setup({ registered: true, autoAccredit: async () => { throw new Error('db down'); } });
    expect((await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN)).draft.status).toBe('hired');
    expect(audit.entries.some((e) => e.action === 'ai_hr.auto_accreditation_failed')).toBe(true);
  });

  it('zablokowana aktywacja (brak agenta) nie wola auto-akredytacji', async () => {
    let n = 0;
    const { svc, draft } = await setup({ registered: true, seeded: false, autoAccredit: async () => { n++; return { status: 'ok', granted: [] }; } });
    await svc.hire(draft.id, { approvalId: 'a1' }, ADMIN);
    expect(n).toBe(0);
  });
});

describe('PgAgentActivation (zapytania)', () => {
  function db(row: Record<string, unknown> | undefined) {
    const calls: Array<{ text: string; params: unknown[] | undefined }> = [];
    return {
      calls,
      query: async (text: string, params?: unknown[]) => {
        calls.push({ text, params });
        return { rows: text.startsWith('SELECT') && row ? [row] : [] };
      },
    };
  }
  it('UPDATE tylko gdy jest ai_system_id', async () => {
    const d = db({ status: 'inactive', ai_system_id: 'sys-1' });
    expect(await new PgAgentActivation(d).activate('d1')).toBe('activated');
    expect(d.calls[1]?.text).toContain("SET status = 'active'");
    expect(d.calls[1]?.params).toEqual([agentUuidFor('ai-hr:d1')]);
    const n = db({ status: 'inactive', ai_system_id: null });
    expect(await new PgAgentActivation(n).activate('d1')).toBe('activated');
    expect(n.calls).toHaveLength(2);
    expect(n.calls[1]?.text).toContain('INSERT INTO ai_systems');
    expect(n.calls[1]?.text).toContain("status = 'active'");
    expect(n.calls[1]?.params).toEqual([agentUuidFor('ai-hr:d1'), 'ai-hr:d1', expect.stringContaining('d1')]);
    expect(await new PgAgentActivation(db(undefined)).activate('d1')).toBe('blocked_no_agent');
    expect(await new PgAgentActivation(db({ status: 'active', ai_system_id: 'x' })).activate('d1')).toBe('already_active');
  });
});
