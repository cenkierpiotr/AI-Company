import type { AuditEntry, AuditSink } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import Fastify, { type FastifyInstance } from 'fastify';
import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { InMemoryAccountStore } from '../../src/auth/accounts.js';
import { addCalendarDays } from '../../src/time/timers.js';
import {
  ACK_DAYS_DEFAULT,
  InMemoryWhistleStore,
  WHISTLE_ROLES,
  WhistleVault,
  anonymizeCaseNumber,
  parseWhistleSettings,
  registerWhistleRoutes,
  type StoredReport,
} from '../../src/whistle/index.js';

const ADMIN_ID = '11111111-1111-4111-8111-111111111111';
const VIEWER_ID = '22222222-2222-4222-8222-222222222222';
const COMPLIANCE_ID = '33333333-3333-4333-8333-333333333333';
const APPROVER_ID = '44444444-4444-4444-8444-444444444444';
const NOW = new Date('2026-12-01T10:00:00Z');
const TZ = 'Europe/Warsaw';

// Vault nagrywający zapisane szyfrogramy: test weryfikuje, że jawna treść nigdy nie opuściła ścieżki.
class RecordingVault implements WhistleVault {
  writes: Array<{ subjectId: string; field: string; value: string }> = [];
  private readonly rows = new Map<string, Buffer>();

  async write(subjectId: string, field: string, value: string): Promise<{ id: string; ciphertext: Buffer }> {
    this.writes.push({ subjectId, field, value });
    const id = randomUUID();
    // Symulacja szyfrowania: w bazie leży szyfrogram, nie jawny tekst.
    const ciphertext = Buffer.concat([Buffer.from([0x01]), Buffer.alloc(12, 0x42), Buffer.from(value, 'utf8'), Buffer.alloc(16, 0x43)]);
    this.rows.set(id, ciphertext);
    return { id, ciphertext };
  }

  async read(id: string): Promise<string> {
    const v = this.rows.get(id);
    if (v === undefined) throw new Error('Brak rekordu.');
    return v.subarray(13, v.length - 16).toString('utf8');
  }
}

class RecordingAudit implements AuditSink {
  entries: AuditEntry[] = [];
  async append(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}

interface Ctx {
  app: FastifyInstance;
  store: InMemoryWhistleStore;
  vault: RecordingVault;
  audit: RecordingAudit;
  clock: FakeClock;
}

function setup(settings: Record<string, unknown> = {}): Ctx {
  const clock = new FakeClock(NOW);
  const store = new InMemoryWhistleStore(clock, { ...parseWhistleSettings({ ack_days: ACK_DAYS_DEFAULT, access_role: 'compliance', ...settings }), tz: TZ });
  const vault = new RecordingVault();
  const audit = new RecordingAudit();
  const app: FastifyInstance = Fastify({ logger: false });
  const accounts = new InMemoryAccountStore();
  accounts.add({ id: ADMIN_ID, personId: 'p-1', login: 'admin', role: 'admin', isActive: true, passwordHash: null });
  accounts.add({ id: VIEWER_ID, personId: 'p-2', login: 'viewer', role: 'viewer', isActive: true, passwordHash: null });
  accounts.add({ id: APPROVER_ID, personId: 'p-4', login: 'approver', role: 'approver', isActive: true, passwordHash: null });
  const byToken: Record<string, string> = {
    admin: ADMIN_ID,
    viewer: VIEWER_ID,
    approver: APPROVER_ID,
    compliance: COMPLIANCE_ID,
  };
  registerWhistleRoutes(app, {
    store,
    vault,
    audit,
    clock,
    // Autentykacja testowa: nagłówek x-user wybiera tożsamość; rolę compliance rozpoznaje accounts.findById.
    authenticate: async (req) => {
      const key = String(req.headers['x-user'] ?? '');
      const id = byToken[key];
      if (!id) return undefined;
      const isCompliance = id === COMPLIANCE_ID;
      return {
        kind: 'human',
        personId: id,
        role: isCompliance ? ('compliance' as never) : key === 'admin' ? 'admin' : key === 'approver' ? 'approver' : 'viewer',
        accountId: id,
        login: key,
      };
    },
    settings: () => ({ ...parseWhistleSettings({ ack_days: ACK_DAYS_DEFAULT, access_role: 'compliance', ...settings }), tz: TZ }),
  });
  return { app, store, vault, audit, clock };
}

const submit = (app: FastifyInstance, body: unknown, headers: Record<string, string> = {}) =>
  app.inject({ method: 'POST', url: '/api/v1/whistle/reports', payload: body as object, headers });

const CONTENT = 'Kierownik XYZ naciska na mnie, żebym fałszował dane w raportach finansowych.';

describe('parseWhistleSettings i anonimizeCaseNumber', () => {
  it('domyślna rola dostępu to compliance, termin przyjęcia 7 dni', () => {
    const s = parseWhistleSettings(undefined);
    expect(s.access_role).toBe('compliance');
    expect(s.ack_days).toBe(7);
  });

  it('rola dostępu tylko z zamkniętej listy', () => {
    expect(() => parseWhistleSettings({ access_role: 'viewer', ack_days: 7 })).toThrow();
    expect(() => parseWhistleSettings({ access_role: 'compliance', ack_days: 7 })).not.toThrow();
    expect(() => parseWhistleSettings({ access_role: 'admin', ack_days: 7 })).not.toThrow();
    for (const r of WHISTLE_ROLES) {
      expect(() => parseWhistleSettings({ access_role: r, ack_days: 7 })).not.toThrow();
    }
  });

  it('termin przyjęcia w dniach kalendarzowych 1-30', () => {
    expect(() => parseWhistleSettings({ access_role: 'compliance', ack_days: 0 })).toThrow();
    expect(() => parseWhistleSettings({ access_role: 'compliance', ack_days: 31 })).toThrow();
    expect(() => parseWhistleSettings({ access_role: 'compliance', ack_days: 7 })).not.toThrow();
  });

  it('numer sprawy jest losowy, nie zawiera treści ani sekwencji per zgłaszający', () => {
    const a = anonymizeCaseNumber();
    const b = anonymizeCaseNumber();
    expect(a).not.toBe(b);
    expect(a).toMatch(/^WH-[A-Z0-9-]+$/);
    expect(a.length).toBeGreaterThanOrEqual(10);
  });
});

describe('POST /api/v1/whistle/reports (formularz anonimowy)', () => {
  it('przyjmuje zgłoszenie bez sesji i zwraca numer sprawy do późniejszej weryfikacji', async () => {
    const { app, store } = setup();
    const res = await submit(app, { content: CONTENT });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.case_number).toMatch(/^WH-/);
    expect(body.acknowledged).toBe(false);
    expect(store.reports).toHaveLength(1);
  });

  it('NIE zapisuje IP, user-agent ani identyfikatora sesji mimo wysłania nagłówków', async () => {
    const { app, store, vault, audit } = setup();
    const res = await submit(app, { content: CONTENT }, {
      'x-forwarded-for': '203.0.113.7',
      'x-real-ip': '198.51.100.9',
      'user-agent': 'Mozilla/5.0 (whistle-test)',
      cookie: 'acos_session=abc123; other=1',
      authorization: 'Bearer xyz',
      'x-csrf-token': 'zzz',
      referer: 'https://example.com/whistle',
      'accept-language': 'pl-PL,pl;q=0.9',
    });
    expect(res.statusCode).toBe(201);
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    // Negatywny test anonimowości: żaden identyfikator klienta nie wycieka do sklepu, vaultu, audytu ani odpowiedzi.
    const dump = JSON.stringify({ report, audit: audit.entries, body: res.json(), headers: res.headers });
    for (const leaked of ['203.0.113.7', '198.51.100.9', 'Mozilla', 'abc123', 'xyz', 'example.com', 'pl-PL']) {
      expect(dump).not.toContain(leaked);
    }
    expect(report.ip).toBeUndefined();
    expect(report.sessionId).toBeUndefined();
    expect(report.userAgent).toBeUndefined();
    expect(vault.writes).toHaveLength(1);
    expect(vault.writes[0]).toMatchObject({ field: 'content' });
  });

  it('zwraca te same pola niezależnie od stanu sesji (brak różnicy odpowiedzi)', async () => {
    const { app } = setup();
    const anonymous = await submit(app, { content: 'Zgłoszenie A' });
    const withSession = await submit(app, { content: 'Zgłoszenie A' }, { cookie: 'acos_session=tok' });
    expect(anonymous.statusCode).toBe(withSession.statusCode);
    expect(Object.keys(anonymous.json()).sort()).toEqual(Object.keys(withSession.json()).sort());
  });

  it('treść leży w bazie jako szyfrogram (ciphertext), nigdy jawnie', async () => {
    const { app, store, vault } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    // Sklep trzyma referencję do zaszyfrowanego rekordu i kopię szyfrogramu, nigdy jawny tekst.
    expect(report.vaultRef).toMatch(/^[0-9a-f-]{36}$/);
    expect(report.ciphertext).toBeDefined();
    const dump = JSON.stringify(report);
    expect(dump).not.toContain(CONTENT);
    expect(dump).not.toContain(Buffer.from(CONTENT, 'utf8').toString('base64'));
    // Szyfrogram odszyfrowuje wyłącznie ścieżka vault.
    expect(await vault.read(report.vaultRef)).toBe(CONTENT);
  });

  it('limit per źródło: czwarte zgłoszenie z jednego adresu odrzucone, inny adres przechodzi (F-11)', async () => {
    const { app } = setup();
    const from = (ip: string, n: number) =>
      app.inject({ method: 'POST', url: '/api/v1/whistle/reports', payload: { content: `Zgłoszenie ${n}` }, remoteAddress: ip });
    for (let i = 1; i <= 3; i++) expect((await from('10.0.0.1', i)).statusCode).toBe(201);
    const blocked = await from('10.0.0.1', 4);
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().code).toBe('RATE_LIMITED');
    expect((await from('10.0.0.2', 5)).statusCode).toBe(201);
  });

  it('limit globalny okna: po wyczerpaniu kolejne źródła odrzucone, okno wygasa', async () => {
    const { app, clock } = setup();
    const from = (n: number) =>
      app.inject({ method: 'POST', url: '/api/v1/whistle/reports', payload: { content: `Zgłoszenie ${n}` }, remoteAddress: `10.1.0.${n}` });
    for (let i = 1; i <= 20; i++) expect((await from(i)).statusCode).toBe(201);
    expect((await from(21)).statusCode).toBe(429);
    clock.advance(16 * 60_000);
    expect((await from(22)).statusCode).toBe(201);
  });

  it('verify ma limit per źródło (F-16), inne źródło nieblokowane', async () => {
    const { app } = setup();
    const v = (ip: string) => app.inject({ method: 'GET', url: '/api/v1/whistle/verify/AAAA-BBBB', remoteAddress: ip });
    for (let i = 0; i < 30; i++) expect((await v('10.2.0.1')).statusCode).toBe(404);
    expect((await v('10.2.0.1')).statusCode).toBe(429);
    expect((await v('10.2.0.2')).statusCode).toBe(404);
  });

  it('waliduje treść: pusta i zbyt długa odrzucone (VALIDATION_FAILED)', async () => {
    const { app } = setup();
    expect((await submit(app, { content: '' })).statusCode).toBe(400);
    expect((await submit(app, { content: 'a'.repeat(20001) })).statusCode).toBe(400);
    expect((await submit(app, {})).statusCode).toBe(400);
    expect((await submit(app, { content: 'ok', extra: 1 })).statusCode).toBe(400);
  });

  it('po przekroczeniu okna limity się zwalniają', async () => {
    const { app, clock } = setup();
    for (let i = 0; i < 5; i++) await submit(app, { content: `Z${i}` });
    expect((await submit(app, { content: 'limit' })).statusCode).toBe(429);
    clock.advance(16 * 60_000);
    expect((await submit(app, { content: 'nowe' })).statusCode).toBe(201);
  });
});

describe('odczyt zgłoszeń: TYLKO rola wskazana w ustawieniach', () => {
  it('viewer, approver i admin BEZ roli compliance dostępu nie mają odczytu', async () => {
    const { app } = setup();
    await submit(app, { content: CONTENT });
    const list = (u: string) => app.inject({ method: 'GET', url: '/api/v1/whistle/reports', headers: { 'x-user': u } });
    expect((await list('viewer')).statusCode).toBe(403);
    expect((await list('approver')).statusCode).toBe(403);
    expect((await list('admin')).statusCode).toBe(403);
  });

  it('konto z rolą wskazaną w ustawieniach widzi listę i odczytuje treść', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    const list = await app.inject({ method: 'GET', url: '/api/v1/whistle/reports', headers: { 'x-user': 'compliance' } });
    expect(list.statusCode).toBe(200);
    const rows = list.json().reports as unknown[];
    expect(rows).toHaveLength(1);
    const one = await app.inject({ method: 'GET', url: `/api/v1/whistle/reports/${report.id}`, headers: { 'x-user': 'compliance' } });
    expect(one.statusCode).toBe(200);
    expect(one.json().content).toBe(CONTENT);
    expect(one.json().case_number).toBe(report.caseNumber);
  });

  it('zmiana roli odbioru w ustawieniach odmawia byłemu i wpuszcza nowego', async () => {
    const { app } = setup({ access_role: 'admin' });
    await submit(app, { content: CONTENT });
    expect((await app.inject({ method: 'GET', url: '/api/v1/whistle/reports', headers: { 'x-user': 'admin' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/whistle/reports', headers: { 'x-user': 'compliance' } })).statusCode).toBe(403);
  });

  it('lista nie zwraca jawnej treści ani szyfrogramu (tylko metadane)', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    const list = await app.inject({ method: 'GET', url: '/api/v1/whistle/reports', headers: { 'x-user': 'compliance' } });
    const dump = JSON.stringify(list.json());
    expect(dump).not.toContain(CONTENT);
    expect(dump).not.toContain(String(report.ciphertext));
    expect(dump).not.toContain(report.vaultRef);
  });

  it('zgłoszenie po id: 404 dla nieistniejącego', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: `/api/v1/whistle/reports/${randomUUID()}`, headers: { 'x-user': 'compliance' } });
    expect(res.statusCode).toBe(404);
  });
});

describe('potwierdzenie przyjęcia w 7 dni (timer statutory)', () => {
  it('zgłoszenie ma termin przyjęcia = received_at + 7 dni kalendarzowych w strefie instancji', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    expect(report.ackDueAt?.toISOString()).toBe(addCalendarDays(NOW, 7, TZ).toISOString());
  });

  it('weryfikacja statusu po numerze sprawy NIE ujawnia treści ani wymaga sesji', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    const res = await app.inject({ method: 'GET', url: `/api/v1/whistle/verify/${report.caseNumber}` });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('new');
    expect(body.acknowledged).toBe(false);
    expect(JSON.stringify(body)).not.toContain(CONTENT);
  });

  it('potwierdzenie przyjęcia przez compliance ustawia status acknowledged i czyści termin', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    const res = await app.inject({ method: 'POST', url: `/api/v1/whistle/reports/${report.id}/acknowledge`, headers: { 'x-user': 'compliance' } });
    expect(res.statusCode).toBe(204);
    const after = store.reports[0] as StoredReport;
    expect(after.status).toBe('acknowledged');
    expect(after.ackDueAt).toBeUndefined();
  });

  it('acknowledge tylko rola compliance, nie admin bez wskazania', async () => {
    const { app, store } = setup();
    await submit(app, { content: CONTENT });
    const report = store.reports[0] as StoredReport & Record<string, unknown>;
    const res = await app.inject({ method: 'POST', url: `/api/v1/whistle/reports/${report.id}/acknowledge`, headers: { 'x-user': 'admin' } });
    expect(res.statusCode).toBe(403);
    expect((store.reports[0] as StoredReport).status).toBe('new');
  });
});

describe('audyt zgłoszeń: metadane bez treści', () => {
  it('audyt zapisuje fakt i numer sprawy, ale nigdy treść', async () => {
    const { app, audit } = setup();
    await submit(app, { content: CONTENT });
    const dump = JSON.stringify(audit.entries);
    expect(dump).not.toContain(CONTENT);
    expect(audit.entries.some((e) => e.action === 'whistle.report_received')).toBe(true);
  });
});

describe('AI literacy (art. 4 AI Act)', () => {
  const post = (app: FastifyInstance, body: unknown, user: string) =>
    app.inject({ method: 'POST', url: '/api/v1/ai-literacy/records', headers: { 'x-user': user }, payload: body as object });

  it('zapis ukończenia modułu: person_id z sesji, tylko znane moduły', async () => {
    const { app, store } = setup();
    const res = await post(app, { module: 'ai-act-basics' }, 'admin');
    expect(res.statusCode).toBe(201);
    expect(store.literacy).toHaveLength(1);
    expect(store.literacy[0]).toMatchObject({ personId: ADMIN_ID, module: 'ai-act-basics' });
    expect((await post(app, { module: 'nieistniejacy' }, 'admin')).statusCode).toBe(400);
  });

  it('widok osobisty: osoba widzi tylko swoje rekordy', async () => {
    const { app } = setup();
    await post(app, { module: 'ai-act-basics' }, 'admin');
    await post(app, { module: 'ai-act-basics' }, 'compliance');
    const mine = await app.inject({ method: 'GET', url: '/api/v1/ai-literacy/records', headers: { 'x-user': 'admin' } });
    expect(mine.statusCode).toBe(200);
    const rows = mine.json().records as Array<{ person_id: string }>;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.person_id).toBe(ADMIN_ID);
  });

  it('CRUD admina: admin widzi wszystkie rekordy z imiennie wskazaną osobą', async () => {
    const { app } = setup();
    await post(app, { module: 'ai-act-basics' }, 'admin');
    await post(app, { module: 'ai-act-basics' }, 'compliance');
    const all = await app.inject({ method: 'GET', url: '/api/v1/ai-literacy/admin/records', headers: { 'x-user': 'admin' } });
    expect(all.statusCode).toBe(200);
    const rows = all.json().records as unknown[];
    expect(rows).toHaveLength(2);
    const forbidden = await app.inject({ method: 'GET', url: '/api/v1/ai-literacy/admin/records', headers: { 'x-user': 'approver' } });
    expect(forbidden.statusCode).toBe(403);
  });

  it('rekord dwukrotnie ukończony jest idempotentny (UNIQUE person+module)', async () => {
    const { app, store } = setup();
    await post(app, { module: 'ai-act-basics' }, 'admin');
    const again = await post(app, { module: 'ai-act-basics' }, 'admin');
    expect([200, 201]).toContain(again.statusCode);
    expect(store.literacy).toHaveLength(1);
  });
});
