import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { FakeSignPort, LegalService } from '../../src/legal/service.js';
import { InMemoryLegalStore } from '../../src/legal/store.js';
import { INTENT_CONTRACT_DEVIATION, INTENT_CONTRACT_SIGN, type Actor } from '../../src/legal/types.js';
import { findTemplate } from '../../src/legal/templates.js';
import { wireLegal } from '../../src/legal/wire.js';

const CID = '33333333-3333-4333-8333-333333333333';
const ROOT = resolve(__dirname, '../../../..');
const AGENT: Actor = { id: 'contract-drafter', kind: 'agent' };
const OLA: Actor = { id: 'ola', kind: 'human' };
const ADAM: Actor = { id: 'adam', kind: 'human' };
const VARS = { zamawiajacy: 'Lumera Sp. z o.o.', wykonawca: 'Wykonawca Testowy', data: '2026-12-10' };

function setup() {
  const store = new InMemoryLegalStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  const signer = new FakeSignPort();
  let n = 0;
  const svc = new LegalService({ store, inbox, audit, signer, clock: new FakeClock(new Date('2026-12-10T10:00:00Z')), newId: () => `id-${++n}` });
  return { store, inbox, audit, signer, svc };
}

async function draft(svc: LegalService, actor: Actor = AGENT) {
  const out = await svc.draftContract(actor, 'umowa-uslugi', VARS, CID);
  if (!out.ok) throw new Error('draft');
  return out.contract;
}

describe('dział prawny: projekt i kontrola klauzul', () => {
  it('projekt ze wzorca zawiera klauzule i stopkę AI; ten sam wniosek dwa razy daje jedną umowę', async () => {
    const { svc, store } = setup();
    const a = await svc.draftContract(AGENT, 'umowa-uslugi', VARS, CID);
    const b = await svc.draftContract(AGENT, 'umowa-uslugi', VARS, CID);
    if (!a.ok || !b.ok) throw new Error('draft');
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.contract.id).toBe(a.contract.id);
    expect(store.contracts.size).toBe(1);
    expect(a.contract.body).toContain('Lumera Sp. z o.o.');
    expect(a.contract.body).toContain('sztucznej inteligencji');
  });

  it('nieznany wzorzec: NOT_FOUND', async () => {
    const { svc } = setup();
    expect(await svc.draftContract(AGENT, 'brak', {}, CID)).toMatchObject({ ok: false, error: { code: 'NOT_FOUND' } });
  });

  it('umowa zgodna ze wzorcem: brak odstępstw, status ready, nic w inboxie', async () => {
    const { svc, inbox, store } = setup();
    const c = await draft(svc);
    expect(await svc.checkClauses(c.id, CID)).toEqual({ ok: true, deviations: [] });
    expect(store.contracts.get(c.id)?.status).toBe('ready');
    expect(inbox.items).toHaveLength(0);
  });

  it('umowa z odstępstwem trafia do inboxu jako attention (brakująca i zmieniona klauzula)', async () => {
    const { svc, inbox, store } = setup();
    const c = await draft(svc);
    const t = findTemplate('umowa-uslugi')!;
    const altered = c.body.replace('miesięcznego okresu wypowiedzenia', 'jednodniowego okresu wypowiedzenia');
    const noConf = altered.replace(`§ poufnosc. Poufność\n${t.clauses[0]!.text}`, '');
    await svc.editBody(c.id, noConf, CID);
    const out = await svc.checkClauses(c.id, CID);
    expect(out).toMatchObject({ ok: true });
    if (!out.ok) return;
    expect(out.deviations).toEqual([
      { clauseId: 'poufnosc', kind: 'missing' },
      { clauseId: 'rozwiazanie', kind: 'altered' },
    ]);
    expect(store.contracts.get(c.id)?.status).toBe('deviations');
    expect(inbox.items).toHaveLength(1);
    expect(inbox.items[0]?.type).toBe(INTENT_CONTRACT_DEVIATION);
    expect(inbox.items[0]?.payload).toMatchObject({ zone: 'attention', contractId: c.id });
  });
});

describe('dział prawny: podpis (ADR-0014)', () => {
  it('próba podpisu/wniosku przez agenta zwraca FORBIDDEN i wpis audytu', async () => {
    const { svc, audit, signer, inbox } = setup();
    const c = await draft(svc);
    await svc.checkClauses(c.id, CID);
    expect(await svc.requestSignature(AGENT, c.id, CID)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(await svc.signContract(AGENT, 'id-x', CID)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(audit.entries.filter((e) => e.action === 'contract.sign_denied')).toHaveLength(2);
    expect(signer.signed).toHaveLength(0);
    expect(inbox.items.some((i) => i.type === INTENT_CONTRACT_SIGN)).toBe(false);
  });

  it('umowa nieprzeszła kontroli lub z odstępstwami nie dostaje wniosku o podpis', async () => {
    const { svc } = setup();
    const c = await draft(svc);
    expect(await svc.requestSignature(OLA, c.id, CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
    await svc.editBody(c.id, 'treść bez klauzul', CID);
    await svc.checkClauses(c.id, CID);
    expect(await svc.requestSignature(OLA, c.id, CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('człowiek składa wniosek (approval critical), drugi wniosek nie powstaje, wnioskodawca nie podpisuje', async () => {
    const { svc, inbox, signer, store } = setup();
    const c = await draft(svc);
    await svc.checkClauses(c.id, CID);
    const r = await svc.requestSignature(OLA, c.id, CID);
    if (!r.ok) throw new Error('request');
    expect(inbox.items.at(-1)).toMatchObject({ type: INTENT_CONTRACT_SIGN, payload: { zone: 'critical' } });
    expect(await svc.requestSignature(OLA, c.id, CID)).toMatchObject({ ok: false });
    expect(store.signatures.size).toBe(1);
    expect(await svc.signContract(OLA, r.request.id, CID)).toMatchObject({ ok: false, error: { code: 'FORBIDDEN' } });
    expect(signer.signed).toHaveLength(0);
    expect(await svc.signContract(ADAM, r.request.id, CID)).toEqual({ ok: true });
    expect(signer.signed).toEqual([{ contractId: c.id, signerId: 'adam' }]);
    expect(store.contracts.get(c.id)?.status).toBe('signed');
    expect(await svc.signContract(ADAM, r.request.id, CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });

  it('po wniosku o podpis treść jest niezmienna', async () => {
    const { svc } = setup();
    const c = await draft(svc);
    await svc.checkClauses(c.id, CID);
    await svc.requestSignature(OLA, c.id, CID);
    expect(await svc.editBody(c.id, 'podmiana', CID)).toMatchObject({ ok: false, error: { code: 'CONFLICT' } });
  });
});

describe('dział prawny: wire i definicje', () => {
  it('wire składa usługę na atrapie bazy', () => {
    const { store, inbox, audit } = setup();
    const base = { db: { query: async () => ({ rows: [] }) }, clock: new FakeClock(new Date(0)), inbox, audit, store };
    expect(wireLegal({ ...base, env: {} })).toBeUndefined();
    expect(wireLegal({ ...base, env: { LEGAL_ENABLED: '1' } })?.service).toBeInstanceOf(LegalService);
  });

  it('proces: jeden approval intent.contract.sign; agenci bez narzędzi spoza allowlisty i bez podpisu', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/legal-contract.yaml'), 'utf8')) as { steps: Array<{ kind: string; intent_type?: string }> };
    expect(proc.steps.filter((s) => s.kind === 'approval')).toHaveLength(1);
    expect(proc.steps.at(-1)?.intent_type).toBe('intent.contract.sign');
    const allow = new Set(['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric']);
    for (const f of ['contract-drafter', 'clause-checker']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/legal/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      expect(a.tools.every((t) => allow.has(t))).toBe(true);
    }
  });
});
