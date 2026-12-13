// Serwer testowy e2e: core (Fastify) + Next w jednym procesie, magazyny w pamięci, bez Postgresa i NATS.
// Hasło kont z E2E_PASSWORD (nigdy w repo). Konta: admin, viewer, approver. Inbox z pozycjami testowymi (T08).
import { SystemClock, intentSubject } from '@acos/contracts';
import { buildApp } from '@acos/core/app';
import {
  InMemoryAccountStore,
  InMemorySessionStore,
  SessionService,
  hashPassword,
  registerAuthRoutes,
} from '@acos/core/auth/index';
import { InMemoryStepHub, registerEventsStreamRoute, registerSystemStateRoute } from '@acos/core/api/index';
import { createAuthenticator } from '@acos/core/auth/index';
import { InMemoryKillSwitchStore, KillSwitchService, registerKillSwitchRoute } from '@acos/core/safety/index';
import {
  InMemoryBatchRuleStore,
  InMemoryContentVault,
  InMemoryEditFreeRateReader,
  InMemoryInboxStore,
  registerBatchRoutes,
  registerInboxRoutes,
} from '@acos/core/inbox/index';
import { loadNextHandler, registerSecurityHeaders, registerWeb } from '@acos/core/web/index';
import { registerDemoApi } from './demo-api.ts';
import { registerDemoExtra } from './demo-api-extra.ts';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const password = process.env['E2E_PASSWORD'];
if (!password) throw new Error('Ustaw E2E_PASSWORD');
const port = Number(process.env['E2E_PORT'] ?? 3100);
process.env['PORT'] = String(port);

const clock = new SystemClock();
const accounts = new InMemoryAccountStore();
const passwordHash = await hashPassword(password);
for (const [login, role] of [
  ['admin', 'admin'],
  ['viewer', 'viewer'],
  ['approver', 'approver'],
] as const) {
  accounts.add({ id: randomUUID(), personId: randomUUID(), login, role, isActive: true, passwordHash });
}
const sessions = new SessionService({ store: new InMemorySessionStore(), clock });
const audit = { append: async (): Promise<void> => undefined };
const hub = new InMemoryStepHub();
// Historia kroków na zadanie (tylko demo): nowy subskrybent SSE dostaje poprzednie kroki, żeby zrzuty miały treść.
type StepEv = Parameters<Parameters<InMemoryStepHub['subscribe']>[1]>[0];
const stepHistory = new Map<string, Map<number, StepEv>>();
const stepSource = {
  subscribe: (taskId: string, onStep: (s: StepEv) => void) => {
    const un = hub.subscribe(taskId, onStep);
    if (DEMO) for (const st of [...(stepHistory.get(taskId)?.values() ?? [])].sort((x, y) => x.payload.seq - y.payload.seq)) onStep(st);
    return un;
  },
};
const emitStep = (taskId: string, seq: number, kind: 'tool_call' | 'final' | 'error', label: string): void => {
  const ev = { taskId, payload: { task_id: taskId, seq, kind, label }, ts: clock.now().toISOString(), actorKind: 'system', actorId: 'e2e' };
  if (!stepHistory.has(taskId)) stepHistory.set(taskId, new Map());
  stepHistory.get(taskId)?.set(seq, ev);
  hub.emit(ev);
};
const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit as never);
const authenticate = createAuthenticator({ bearer: async () => undefined, sessions, accounts, secureCookies: false });
const secureCookies = false;
const authenticator = createAuthenticator({ bearer: async () => undefined, sessions, accounts, secureCookies });
const inbox = new InMemoryInboxStore(clock);
const agentId = randomUUID();
const DEMO = process.env['E2E_SEED_COMPANY'] === '1';
const seed = (type: string, payload: Record<string, unknown>, taint: 'trusted' | 'internal' | 'untrusted', requiresContentPreview = false) =>
  inbox.enqueue({ intentId: randomUUID(), agentId, type, requiresContentPreview, taint, payload });
if (!DEMO) {
  await seed(intentSubject('task', 'create'), { title: 'Zaktualizuj notatki spotkania', description: 'Dopisz ustalenia z poniedziałku.', due: '2026-12-05' }, 'internal');
  await seed(
    intentSubject('email', 'draft_reply'),
    { to: 'anna@example.com', subject: 'Re: Oferta', body: 'Dzień dobry,\n\ndziękuję za ofertę.\nPozdrawiam' },
    'internal',
    true,
  );
  await seed(intentSubject('payment', 'prepare'), { recipient: 'ACME Sp. z o.o.', iban: 'PL61109010140000071219812874', amount: 1250.5, currency: 'PLN', title: 'Faktura 12/2026' }, 'internal');
  await seed(intentSubject('task', 'create'), { title: 'Sprawdź załącznik od nieznanego nadawcy', description: 'Treść z zewnątrz.', due: '2026-12-06' }, 'untrusted');
}
// Firma demonstracyjna (fala 45, nagrania marketingowe): tylko przy E2E_SEED_COMPANY=1, żeby nie zmieniać liczności pozycji w innych specach.
if (process.env['E2E_SEED_COMPANY'] === '1') {
  const seedPath = fileURLToPath(new URL('../../../scripts/demo/seed-medium-company.ts', import.meta.url));
  const mod = (await import(seedPath)) as {
    seedMediumCompany: (d: { accounts: InMemoryAccountStore; inbox: InMemoryInboxStore; passwordHash: string }) => Promise<unknown>;
  };
  await mod.seedMediumCompany({ accounts, inbox, passwordHash });
}
if (DEMO) {
  // Metryki decyzji do nagrań (tylko demo): syntetyczne, deterministyczne wiersze zamiast zer (bez osób, bez kwot).
  type Row = Awaited<ReturnType<typeof inbox.metricRows>>[number];
  const base = Date.parse('2026-12-05T08:00:00.000Z');
  const rows: Row[] = [];
  for (let i = 0; i < 128; i += 1) {
    const control = i % 11 === 0;
    const outcome: Row['outcome'] = control ? (i % 66 === 0 ? 'control_missed' : 'control_caught') : i % 11 === 5 ? 'edited' : i % 17 === 3 ? 'rejected' : 'approved';
    const ms = 22_000 + ((i * 7919) % 31) * 1000;
    const decidedAt = new Date(base + i * 240_000);
    rows.push({
      zone: i % 5 === 0 ? 'critical' : i % 5 < 3 ? 'attention' : 'routine',
      shownAt: new Date(decidedAt.getTime() - ms),
      decidedAt,
      expandedSections: i % 3,
      outcome,
      controlItem: control,
      auditSample: i % 16 === 0,
    });
  }
  inbox.metricRows = async () => rows;
}
if (DEMO) {
  // Historia zadania pokazowego (obieg faktury), widoczna w widoku postępu.
  const t = '44444444-4444-4444-8444-444444444444';
  emitStep(t, 1, 'tool_call', 'Pobrano fakturę z KSeF');
  emitStep(t, 2, 'tool_call', 'Odczytano dane i pozycje faktury');
  emitStep(t, 3, 'tool_call', 'Sprawdzono kontrahenta i kwotę względem progu');
  emitStep(t, 4, 'tool_call', 'Przygotowano przelew do akceptacji');
  emitStep(t, 5, 'final', 'Czeka na zatwierdzenie przez człowieka');
}
// Paczka zatwierdzen (T08): regula dla typu BATCH_TYPE; pozycje seedowane na zadanie przez /e2e/seed-batch.
const BATCH_TYPE = intentSubject('procurement', 'order');
const batchRules = new InMemoryBatchRuleStore();
await batchRules.create({ id: randomUUID(), role: 'admin' }, { intentType: BATCH_TYPE, maxAmountMinor: 100_000, whitelist: ['acme'], createdBy: randomUUID() });
const seedBatch = (amountMinor: number, taint: 'trusted' | 'untrusted') =>
  inbox.enqueue({ intentId: randomUUID(), agentId, type: BATCH_TYPE, requiresContentPreview: false, taint, payload: { amount_minor: amountMinor, vendor: 'acme' } });
const handler = await loadNextHandler(fileURLToPath(new URL('..', import.meta.url)));

const app = buildApp({
  checks: { postgres: async () => undefined, nats: async () => undefined },
  register: (a) => {
    registerSecurityHeaders(a, { secure: secureCookies });
    registerAuthRoutes(a, { accounts, sessions, audit, clock, secureCookies });
    // Tylko e2e: zadania nie istnieją w bazie, więc podgląd dostępny dla zalogowanego człowieka.
    registerEventsStreamRoute(a, { authenticate, source: stepSource, canViewTask: async (who) => who.kind === 'human' });
    registerKillSwitchRoute(a, {
      service: killSwitch,
      authenticate: async (req) => {
        const who = await authenticate(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    registerSystemStateRoute(a, {
      authenticate,
      clock,
      killSwitch,
      nightMode: async () => ({ enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' }) as never,
      outboxCounts: async () => ({ pending: DEMO ? 0 : 2, dead: 0 }),
      llmBudget: { dailyLimitPerAgent: 100, usageToday: async () => [{ agentId: 'a-1', calls: 5 }] },
      breakers: async () => [{ name: 'llm.codix', open: false }],
    });
    // Tylko e2e: producent kroków (w produkcji kroki płyną z MCP /internal/task-step przez NATS).
    a.post('/e2e/step', async (req, reply) => {
      const b = req.body as { task_id: string; seq: number; kind: 'tool_call' | 'final' | 'error'; label: string };
      emitStep(b.task_id, b.seq, b.kind, b.label);
      return reply.code(204).send();
    });
    a.post('/e2e/step-reset', async (req, reply) => {
      stepHistory.delete((req.body as { task_id: string }).task_id);
      return reply.code(204).send();
    });
    registerInboxRoutes(a, {
      store: inbox,
      audit,
      vault: new InMemoryContentVault(),
      clock,
      instanceId: 'e2e',
      authenticate: async (req) => {
        const who = await authenticator(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    registerBatchRoutes(a, {
      store: inbox,
      rules: batchRules,
      audit,
      clock,
      instanceId: 'e2e',
      rng: () => 1, // deterministycznie: bez losowego wymuszenia pojedynczej decyzji
      rates: new InMemoryEditFreeRateReader(),
      authenticate: async (req) => {
        const who = await authenticator(req);
        return who && who.kind === 'human' ? { id: who.personId, role: who.role } : undefined;
      },
    });
    // Tylko e2e: seed pozycji paczki na zadanie specu (nie zasmieca strefy inboxu innych specow).
    // Idempotentny: worker Playwrighta po padnietym tescie startuje ponownie i wolalby seed drugi raz (6 i 9 pozycji zamiast 3).
    let batchSeeded = false;
    a.post('/e2e/seed-batch', async () => {
      if (batchSeeded) return { ok: true };
      batchSeeded = true;
      await seedBatch(5_000, 'trusted');
      await seedBatch(12_345, 'trusted');
      await seedBatch(99_900, 'trusted');
      await seedBatch(7_000, 'untrusted');
      await seedBatch(500_000, 'trusted');
      return { ok: true };
    });
    if (DEMO) {
      registerDemoApi(a as never, authenticator as never);
      registerDemoExtra(a as never, authenticator as never);
    }
    registerWeb(a, { handler, sessions, accounts, secureCookies });
  },
});
await app.listen({ host: '127.0.0.1', port });
