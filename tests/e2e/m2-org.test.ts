import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { InMemoryAccreditationRepo, accreditAgent } from '../../apps/core/src/agents/accreditation.js';
import { InMemoryAiRegister } from '../../apps/core/src/compliance/ai-register.js';
import { InMemoryIncidentStore, IncidentRegistry } from '../../apps/core/src/compliance/incident-clock.js';
import { ChatOpsApproval, type SecondFactorVerifier } from '../../apps/core/src/chatops/approval.js';
import { ApprovalCodeService, InMemoryCodeStore } from '../../apps/core/src/chatops/codes.js';
import { payloadHash } from '../../apps/core/src/chatops/payload-hash.js';
import {
  HandoverService, InMemoryCaseHistory, InMemoryHandoverRepo, InMemoryPeopleDirectory,
} from '../../apps/core/src/handover/index.js';
import { InMemoryBatchRuleStore, approveBatch, proposeBatch } from '../../apps/core/src/inbox/batch.js';
import { InMemoryInboxStore } from '../../apps/core/src/inbox/store.js';
import {
  FakeAlertSink, InMemoryIncidentSink, InMemoryInternalCommStore, InternalCommService, type Party,
} from '../../apps/core/src/internal-comm/index.js';
import { evaluateBec, hashIban, type BecContext, type InboundMail } from '../../apps/core/src/mail/bec-guard.js';
import { DelegationService, InMemoryDelegationStore, type DelegationDirectory } from '../../apps/core/src/org/delegation.js';
import { OrgViolation, validateManagerChange, type OrgPerson } from '../../apps/core/src/org/index.js';
import { FakeAuditSink } from '../../apps/core/src/safety/fake-audit-sink.js';
import { TimerEngine } from '../../apps/core/src/time/timers.js';
import type { NightModeSettings } from '../../apps/core/src/settings/night-mode.js';
import { assignTaskToMember, teamPermissions, type TeamMember } from '../../apps/core/src/teams/index.js';

// M2-T14: E2E warstwy organizacyjnej M2 na implementacjach in-memory (bez Dockera).
// Scenariusze wymagajace Postgresa/NATS/przegladarki sa oznaczone do uruchomienia na serwerze testowym (ACOS_DELL=1).

const root = resolve(import.meta.dirname, '../..');
const H = 3_600_000;
const T0 = new Date('2026-12-01T08:00:00Z');
const ADMIN = '00000000-0000-4000-8000-0000000000ad';
const HUMAN_A = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000001';
const HUMAN_B = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000002';
const HUMAN_C = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000003';
const HUMAN_D = 'aaaaaaaa-aaaa-4aaa-8aaa-000000000004';
const AGENT = 'aaaaaaaa-aaaa-4aaa-8aaa-0000000000a1';
const SKILL = '33333333-3333-4333-8333-333333333333';

describe('M2 E2E: osoba, stanowisko i agent z akredytacja', () => {
  it('agent nie jest przelozonym czlowieka, a bez akredytacji nie dostaje zadania', async () => {
    const people: OrgPerson[] = [
      { id: HUMAN_A, kind: 'human', managerId: null },
      { id: HUMAN_B, kind: 'human', managerId: null },
      { id: AGENT, kind: 'agent', managerId: HUMAN_A },
    ];
    let code: string | undefined;
    try {
      validateManagerChange(people, HUMAN_B, AGENT);
    } catch (e) {
      code = e instanceof OrgViolation ? e.code : 'OTHER';
    }
    expect(code).toBe('AGENT_MANAGER_FORBIDDEN');

    const repo = new InMemoryAccreditationRepo();
    const register = new InMemoryAiRegister();
    register.link(AGENT, 'sys-1');
    const audit = new FakeAuditSink();
    const clock = new FakeClock(T0);
    const member: TeamMember = { personId: AGENT, kind: 'agent', role: 'member', permissions: ['read'], manifestPermissions: ['read'] };

    const before = await assignTaskToMember({ accreditations: repo }, member, 'c-1');
    expect(before.ok).toBe(false);
    if (!before.ok) expect(before.error.code).toBe('AGENT_NOT_ACCREDITED');

    const granted = await accreditAgent(
      { repo, register, skills: { isActive: async () => true }, audit, clock },
      { actor: { id: ADMIN, role: 'admin' }, agentId: AGENT, skillId: SKILL, correlationId: 'c-2' },
    );
    expect(granted.ok).toBe(true);
    expect((await assignTaskToMember({ accreditations: repo }, member, 'c-3')).ok).toBe(true);
  });
});

describe('M2 E2E: zespoly i delegacja (zastepstwo)', () => {
  const kinds: Record<string, 'human' | 'agent'> = { [HUMAN_A]: 'human', [HUMAN_B]: 'human', [HUMAN_C]: 'human', [HUMAN_D]: 'human', [AGENT]: 'agent', [ADMIN]: 'human' };
  const dir: DelegationDirectory = {
    kindOf: async (id) => kinds[id] ?? null,
    roleOf: async (id) => (id === HUMAN_A ? 'approver' : id === ADMIN ? 'admin' : kinds[id] ? 'viewer' : null),
  };
  const mk = () => {
    const clock = new FakeClock(T0);
    const audit = new FakeAuditSink();
    const svc = new DelegationService({ store: new InMemoryDelegationStore(), directory: dir, clock, audit });
    return { clock, audit, svc };
  };
  const input = (from: string, to: string) => ({
    fromPersonId: from, toPersonId: to, scope: 'all' as const, validFrom: T0, validTo: new Date(T0.getTime() + 24 * H),
    reasonCode: 'vacation' as const, createdBy: ADMIN,
  });

  it('uprawnienia zespolu = przeciecie, agent nie poszerza', () => {
    const members: TeamMember[] = [
      { personId: HUMAN_A, kind: 'human', role: 'lead', permissions: ['read', 'write', 'pay'] },
      { personId: AGENT, kind: 'agent', role: 'member', permissions: ['read', 'write', 'pay'], manifestPermissions: ['read'] },
    ];
    expect(teamPermissions(members)).toEqual(['read']);
  });

  it('zastepstwo dziala tylko w oknie, lancuch max 2, delegacja na agenta zabroniona', async () => {
    const { svc, clock, audit } = mk();
    expect((await svc.create(input(HUMAN_A, AGENT))).ok).toBe(false);
    expect((await svc.create(input(HUMAN_A, HUMAN_B))).ok).toBe(true);
    expect((await svc.create(input(HUMAN_B, HUMAN_C))).ok).toBe(true);
    expect((await svc.create(input(HUMAN_C, HUMAN_D))).ok).toBe(false);
    expect((await svc.effectiveApprovers(HUMAN_A)).map((x) => x.personId)).toContain(HUMAN_C);
    clock.advance(25 * H);
    expect((await svc.effectiveApprovers(HUMAN_A)).map((x) => x.personId)).toEqual([HUMAN_A]);
    expect(audit.entries.map((e) => e.action)).toContain('delegation.created');
  });
});

describe('M2 E2E: wiadomosci wewnetrzne i petla causation_depth', () => {
  const A: Party = { kind: 'agent', id: 'agent-a' };
  const B: Party = { kind: 'agent', id: 'agent-b' };
  const H1: Party = { kind: 'human', id: 'human-1' };

  it('szosty skok odrzucony, watek wstrzymany, incydent i alert zarejestrowane', async () => {
    const store = new InMemoryInternalCommStore();
    const incidents = new InMemoryIncidentSink();
    const alerts = new FakeAlertSink();
    const audit = new FakeAuditSink();
    await store.createThread({ id: 't1', subject: 'E2E', teamId: null, createdBy: H1.id });
    for (const p of [A, B, H1]) await store.addParticipant('t1', p);
    const svc = new InternalCommService({ store, audit, incidents, alerts, clock: new FakeClock(T0), maxDepthSetting: async () => null });
    let n = 0;
    const send = (sender: Party, recipient: Party, causationId: string) =>
      svc.send({ messageId: `m-${(n += 1)}`, threadId: 't1', sender, recipient, causationId, taintSources: ['human:op'], correlationId: 'c-1' });
    const first = await send(H1, A, 'root');
    expect(first.ok).toBe(true);
    let prev = first.ok ? first.message.id : '';
    const pairs: [Party, Party][] = [[A, B], [B, A], [A, B], [B, A], [A, B], [B, A]];
    let rejected = false;
    for (const [s, r] of pairs) {
      const res = await send(s, r, prev);
      if (res.ok) {
        prev = res.message.id;
      } else {
        rejected = true;
        expect(res.rule).toBe('depth_exceeded');
        break;
      }
    }
    expect(rejected).toBe(true);
    expect((await store.getThread('t1'))?.status).toBe('paused');
    expect(incidents.incidents).toHaveLength(1);
    expect(alerts.alerts[0]?.code).toBe('depth_exceeded');
  });
});

describe('M2 E2E: ChatOps z payload_hash i batch inbox', () => {
  class Factor implements SecondFactorVerifier {
    calls = 0;
    async verify(): Promise<boolean> {
      this.calls += 1;
      return true;
    }
  }

  async function chatops(payload: Record<string, unknown>) {
    const clock = new FakeClock(T0);
    const inbox = new InMemoryInboxStore(clock);
    await inbox.enqueue({ intentId: 'i-1', agentId: null, type: 'intent.email.send', requiresContentPreview: false, taint: 'trusted', payload } as never);
    const rec = (await inbox.list({ limit: 5 }))[0]!;
    const draft = (await inbox.draft(rec.id))!;
    const factor = new Factor();
    const codes = new ApprovalCodeService({ clock, store: new InMemoryCodeStore(), pepper: 'e2e-pepper-0123456789abcdef0123456789' });
    const ops = new ChatOpsApproval({ clock, inbox, codes, secondFactor: factor, amountThresholdMinor: 100_000 });
    return { clock, inbox, rec, factor, ops, hash: payloadHash(draft) };
  }

  it('zatwierdzenie dziala tylko na wyswietlony payload_hash, kod wygasa po 10 min', async () => {
    const c = await chatops({ to: 'x', body: 'czesc' });
    const { code } = await c.ops.requestCode(c.rec.id);
    const bad = await c.ops.approve({ approvalId: c.rec.id, approverId: HUMAN_A, code, shownPayloadHash: 'a'.repeat(64) });
    expect(bad.ok).toBe(false);
    c.clock.advance(10 * 60_000 + 1);
    const late = await c.ops.approve({ approvalId: c.rec.id, approverId: HUMAN_A, code, shownPayloadHash: c.hash });
    expect(late.ok).toBe(false);
    expect((await c.inbox.get(c.rec.id))?.status).toBe('pending');
    const fresh = await c.ops.requestCode(c.rec.id);
    const ok = await c.ops.approve({ approvalId: c.rec.id, approverId: HUMAN_A, code: fresh.code, shownPayloadHash: c.hash });
    expect(ok.ok).toBe(true);
    expect(c.factor.calls).toBe(0);
  });

  it('pozycja powyzej progu wymaga drugiego czynnika', async () => {
    const c = await chatops({ to: 'x', amount_minor: 500_000 });
    expect(c.ops.requiresSecondFactor(c.rec, { amount_minor: 500_000 })).toBe(true);
    const { code } = await c.ops.requestCode(c.rec.id);
    const r = await c.ops.approve({ approvalId: c.rec.id, approverId: HUMAN_A, code, shownPayloadHash: c.hash, assertion: {} });
    expect(r.ok).toBe(true);
    expect(c.factor.calls).toBe(1);
  });

  it('batch: taint wyklucza z paczki, zatwierdzenie zapisuje wpis audytu na pozycje', async () => {
    const t = T0.getTime();
    const clock = { now: () => new Date(t), nowMs: () => t };
    const store = new InMemoryInboxStore(clock);
    const rules = new InMemoryBatchRuleStore();
    const admin = { id: ADMIN, role: 'admin' as const };
    const approver = { id: HUMAN_A, role: 'approver' as const };
    const TYPE = 'intent.procurement.order';
    await rules.create(admin, { intentType: TYPE, maxAmountMinor: 100_000, whitelist: ['acme'], createdBy: ADMIN });
    const seed = async (taint: 'trusted' | 'untrusted', i: number) => {
      await store.enqueue({
        intentId: `batch-${i}`, agentId: 'agent-1', type: TYPE, requiresContentPreview: false, taint,
        payload: { amount_minor: 5_000, vendor: 'acme' },
      });
      const rows = store.snapshot();
      return rows[rows.length - 1]!.id;
    };
    const good = [await seed('trusted', 1), await seed('trusted', 2)];
    const tainted = await seed('untrusted', 3);
    const prop = await proposeBatch({ store, rules, rng: () => 1 }, TYPE);
    expect(prop.batch.map((b) => b.approvalId).sort()).toEqual([...good].sort());
    expect(prop.exceptions.find((e) => e.approvalId === tainted)?.reason).toBe('taint');
    const audit = new FakeAuditSink();
    const res = await approveBatch({ store, rules, audit, clock, instanceId: 'e2e', rng: () => 1 }, approver, TYPE, [...good, tainted], 'k-1');
    expect(res.approved.sort()).toEqual([...good].sort());
    expect(res.rejected).toEqual([{ approvalId: tainted, reason: 'taint' }]);
    expect(audit.entries.filter((e) => e.action === 'inbox.approval.decided')).toHaveLength(2);
  });
});

describe('M2 E2E: handover', () => {
  it('odbiorca przejmuje sprawe, poprzedni wlasciciel traci uprawnienia, agent nie dziedziczy zatwierdzania', async () => {
    const CASE = 'case:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
    const people = new InMemoryPeopleDirectory([
      { id: HUMAN_A, kind: 'human', isActive: true },
      { id: HUMAN_B, kind: 'human', isActive: true },
      { id: AGENT, kind: 'agent', isActive: true },
      { id: ADMIN, kind: 'human', isActive: true },
    ]);
    const repo = new InMemoryHandoverRepo();
    let i = 0;
    const svc = new HandoverService({
      repo, people, history: new InMemoryCaseHistory(), audit: new FakeAuditSink(), clock: new FakeClock(T0),
      notifier: { notify: async () => ({ action: 'deliver_now' }) },
      newId: () => `00000000-0000-4000-8000-${String((i += 1)).padStart(12, '0')}`,
    });
    await repo.setOwner(CASE, HUMAN_A, new Date());
    const ctx = { auditEntryIds: ['66666666-6666-4666-8666-666666666661'], piiRefs: ['77777777-7777-4777-8777-777777777771'], taintSources: ['human:' + HUMAN_A] };
    const r = await svc.request({ actor: { personId: HUMAN_A, role: 'user' }, caseRef: CASE, toPerson: HUMAN_B, reasonCode: 'leave', context: ctx, correlationId: 'c-1' });
    if (!r.ok) throw new Error('handover request');
    expect((await svc.accept({ actor: { personId: HUMAN_B, role: 'user' }, handoverId: r.handover.id, correlationId: 'c-2' })).ok).toBe(true);
    expect(await svc.canApprove(HUMAN_A, CASE)).toBe(false);
    expect(await svc.canApprove(HUMAN_B, CASE)).toBe(true);

    const r2 = await svc.request({ actor: { personId: HUMAN_B, role: 'user' }, caseRef: CASE, toPerson: AGENT, reasonCode: 'workload', context: ctx, correlationId: 'c-3' });
    if (!r2.ok) throw new Error('handover to agent');
    const acc = await svc.accept({ actor: { personId: ADMIN, role: 'admin' }, handoverId: r2.handover.id, correlationId: 'c-4' });
    expect(acc.ok && acc.inheritsApproval).toBe(false);
    expect(await svc.canApprove(AGENT, CASE)).toBe(false);
  });
});

describe('M2 E2E: anty-BEC', () => {
  const ctx: BecContext = {
    vendors: [{ id: 'v-abc', name: 'Hurtownia ABC', domains: ['hurtownia-abc.pl'], approvedIbanHashes: [hashIban('PL61109010140000071219812874')], callbackChannels: ['tel:+48221112233'] }],
    ownDomains: ['firma.example'],
    executives: ['Prezes Zarzadu'],
  } as BecContext;

  it('zmiana rachunku od dostawcy trafia do kwarantanny i wymaga czlowieka, kanal zwrotny z rejestru', () => {
    const mail = {
      from: 'faktury@hurtownia-abc.pl',
      subject: 'Zmiana rachunku',
      body: 'Prosimy o platnosc na nowy rachunek PL27114020040000300201355387.',
    } as InboundMail;
    const v = evaluateBec(mail, ctx);
    expect(v.escalate).toBe(true);
    expect(v.quarantine).toBe(true);
    expect(v.taint).toBe('untrusted');
    expect(v.requiresHumanApproval).toBe(true);
    expect(v.autoExecute).toBe(false);
    expect(v.callbackChannels).toEqual(['tel:+48221112233']);
  });
});

describe('M2 E2E: incydent RODO z zegarem 72 h', () => {
  it('zgloszenie do UODO po 72 h od wykrycia, odpala sie takze w nocy', async () => {
    const clock = new FakeClock(new Date('2026-06-01T22:00:00Z')); // 00:00 Warsaw, cisza nocna
    const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
    const timers = new TimerEngine(clock, () => night);
    const reg = new IncidentRegistry(clock, timers, new InMemoryIncidentStore());
    const res = await reg.report({ kind: 'data_breach', severity: 'high' });
    const uodo = res.deadlines.find((d) => d.kind === 'notify_uodo');
    expect(uodo?.dueAt.toISOString()).toBe('2026-06-04T22:00:00.000Z');
    clock.advance(72 * H);
    expect(timers.poll().map((f) => f.id)).toContain(`${res.incident.id}:notify_uodo`);
  });
});

describe('M2 E2E: testy statyczne', () => {
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? walk(p) : p.endsWith('.ts') ? [p] : [];
    });
  const src = walk(join(root, 'apps/core/src'));

  it('brak sciezki ustawiajacej agenta jako manager_id czlowieka poza walidatorem', () => {
    const offenders = src.filter((f) => /manager_?id\s*[:=]\s*[^;\n]*agent/i.test(readFileSync(f, 'utf8')) && !f.includes('/org/tree.ts'));
    expect(offenders).toEqual([]);
  });

  it('brak endpointow raportow lub ocen per osoba', () => {
    const re = /['"`]\/[^'"`]*(person|people|employee)s?\/:?[^'"`/]*\/(report|reports|performance|score|ranking)[^'"`]*['"`]/i;
    const offenders = src.filter((f) => /routes|api/.test(f) && re.test(readFileSync(f, 'utf8')));
    expect(offenders).toEqual([]);
  });
});

// Scenariusze wymagajace infrastruktury: uruchamiane na serwerze testowym (ACOS_DELL=1).
describe.skipIf(!process.env['ACOS_DELL'])('M2 E2E (serwer testowy): Postgres + NATS + Playwright', () => {
  it.todo('migracje 0201-0210 na swiezej bazie, RLS zespolow i delegacji');
  it.todo('ChatOps na emulacji mobilnej (devices Pixel 7): Web Push + WebAuthn');
  it.todo('pelny lancuch audytu po handoverze i batchu (verifyChain na Postgresie)');
});
