import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import type { Actor } from '../../src/w53-common/errors.js';
import { FakeMetricsSource } from '../../src/bi/metrics-source.js';
import { BiService } from '../../src/bi/service.js';
import { InMemoryBiStore } from '../../src/bi/store.js';
import { registerBiRoutes } from '../../src/bi/routes.js';
import { createBi, isBiEnabled } from '../../src/bi/wire.js';
import { BI_REPORT_PUBLISH_INTENT } from '../../src/bi/types.js';

const ROOT = resolve(__dirname, '../../../..');
const AUTHOR: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a1' };
const BOSS: Actor = { kind: 'human', id: '00000000-0000-4000-8000-0000000000a2' };
const AGENT: Actor = { kind: 'agent', id: '00000000-0000-4000-8000-000000005331' };

function setup() {
  const clock = new FakeClock(new Date('2026-12-06T10:00:00Z'));
  const store = new InMemoryBiStore();
  const inbox = new FakeInboxSink();
  const audit = new FakeAuditSink();
  let n = 0;
  const svc = new BiService({ clock, store, inbox, audit, newId: () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}` });
  return { clock, store, inbox, audit, svc };
}
const draft = (s: ReturnType<typeof setup>, title = 'Raport Lumera Q4') => s.svc.draftReport({ title, period: '2026-Q4', body: 'Przychody Lumera rosna.' }, AGENT);

describe('BI: raporty', () => {
  it('agent tworzy tylko szkic; duplikat tytulu nie tworzy drugiego', async () => {
    const s = setup();
    const a = await draft(s);
    expect(a.report.status).toBe('draft');
    const b = await draft(s);
    expect(b.created).toBe(false);
    expect(b.report.id).toBe(a.report.id);
    expect(s.store.reports.items.size).toBe(1);
  });
  it('zly okres, pusty tytul: INVALID', async () => {
    const s = setup();
    await expect(s.svc.draftReport({ title: 'x', period: '2026-13', body: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.draftReport({ title: ' ', period: '2026', body: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('zgloszenie to tylko pozycja inboxu intent.bi.report_publish; agent nie zatwierdza ani nie publikuje', async () => {
    const s = setup();
    const { report } = await draft(s);
    await s.svc.submitForApproval(report.id, AGENT);
    expect(s.inbox.items).toHaveLength(1);
    expect(s.inbox.items[0]).toMatchObject({ type: BI_REPORT_PUBLISH_INTENT, requiresContentPreview: true });
    await expect(s.svc.submitForApproval(report.id, AGENT)).rejects.toMatchObject({ code: 'CONFLICT' });
    await expect(s.svc.decide(report.id, true, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    await expect(s.svc.markPublished(report.id, AGENT)).rejects.toMatchObject({ code: 'FORBIDDEN' });
  });
  it('self-approval zabroniony; publikacja raz i tylko po zatwierdzeniu', async () => {
    const s = setup();
    const { report } = await s.svc.draftReport({ title: 'T', period: '2026', body: 'B' }, AUTHOR);
    await expect(s.svc.markPublished(report.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    await s.svc.submitForApproval(report.id, AUTHOR);
    await expect(s.svc.decide(report.id, true, AUTHOR)).rejects.toMatchObject({ code: 'FORBIDDEN' });
    expect((await s.svc.decide(report.id, true, BOSS)).status).toBe('approved');
    const pub = await s.svc.markPublished(report.id, BOSS);
    expect(pub.doneAt).toBe('2026-12-06T10:00:00.000Z');
    await expect(s.svc.markPublished(report.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
  });
  it('odrzucony nie do publikacji, tytul mozna zalozyc ponownie; nieznany: NOT_FOUND', async () => {
    const s = setup();
    const { report } = await draft(s);
    await s.svc.submitForApproval(report.id, AGENT);
    await s.svc.decide(report.id, false, BOSS);
    await expect(s.svc.markPublished(report.id, BOSS)).rejects.toMatchObject({ code: 'CONFLICT' });
    expect((await draft(s)).created).toBe(true);
    await expect(s.svc.submitForApproval('nie-ma', AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
  });
});

describe('BI: rejestr metryk', () => {
  it('definicja idempotentna po kodzie; zly kod INVALID', async () => {
    const s = setup();
    const a = await s.svc.defineMetric({ code: 'revenue_total', name: 'Przychody', unit: 'PLN' }, AGENT);
    const b = await s.svc.defineMetric({ code: 'revenue_total', name: 'Inna nazwa' }, AGENT);
    expect(b.created).toBe(false);
    expect(b.metric.id).toBe(a.metric.id);
    expect(await s.svc.listMetrics()).toHaveLength(1);
    await expect(s.svc.defineMetric({ code: 'Zly Kod', name: 'x' }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
  });
  it('wartosc okresowa: idempotentna po (kod, okres), wymaga metryki i poprawnych danych', async () => {
    const s = setup();
    await expect(s.svc.recordValue({ code: 'revenue_total', period: '2026-Q4', value: 1 }, AGENT)).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await s.svc.defineMetric({ code: 'revenue_total', name: 'Przychody' }, AGENT);
    const a = await s.svc.recordValue({ code: 'revenue_total', period: '2026-Q4', value: 100 }, AGENT);
    const b = await s.svc.recordValue({ code: 'revenue_total', period: '2026-Q4', value: 999 }, AGENT);
    expect(b.created).toBe(false);
    expect(b.value.value).toBe(100);
    expect(b.value.id).toBe(a.value.id);
    await expect(s.svc.recordValue({ code: 'revenue_total', period: 'Q4', value: 1 }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    await expect(s.svc.recordValue({ code: 'revenue_total', period: '2026-Q3', value: Number.NaN }, AGENT)).rejects.toMatchObject({ code: 'INVALID' });
    expect(await s.svc.listValues('revenue_total')).toHaveLength(1);
  });
  it('port FakeMetricsSource: syntetyczne wartosci Lumera, brakujace raportowane, powtorka nic nie dopisuje', async () => {
    const s = setup();
    for (const code of ['revenue_total', 'active_customers', 'brak_w_zrodle']) await s.svc.defineMetric({ code, name: code }, AGENT);
    const src = new FakeMetricsSource();
    const r = await s.svc.syncFromSource(src, ['revenue_total', 'active_customers', 'brak_w_zrodle'], '2026-Q4', AGENT);
    expect(r).toEqual({ recorded: 2, missing: ['brak_w_zrodle'] });
    expect((await s.svc.listValues('revenue_total'))[0]?.value).toBe(1_410_000);
    expect((await s.svc.syncFromSource(src, ['revenue_total'], '2026-Q4', AGENT)).recorded).toBe(0);
    expect(src.calls).toHaveLength(4);
  });
});

describe('BI: flaga, trasy, definicje', () => {
  it('modul domyslnie wylaczony', () => {
    expect(isBiEnabled({})).toBe(false);
    const s = setup();
    const w = { db: { query: async () => ({ rows: [] }) }, clock: s.clock, inbox: s.inbox, audit: s.audit };
    expect(createBi({ ...w, env: {} })).toBeUndefined();
    expect(createBi({ ...w, env: { BI_ENABLED: '1' } })?.service).toBeInstanceOf(BiService);
  });
  it('trasy: 401, viewer nie pisze, compliance bez dostepu, wylaczony 409, admin dziala', async () => {
    const s = setup();
    let who: { id: string; role: 'admin' | 'approver' | 'viewer' | 'compliance' } | undefined;
    const mk = async (service?: BiService) => {
      const app = Fastify();
      registerBiRoutes(app, { service, authenticate: async () => who });
      await app.ready();
      return app;
    };
    const app = await mk(s.svc);
    const body = { title: 'T', period: '2026-Q4', body: 'B' };
    who = undefined;
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/reports', payload: body })).statusCode).toBe(401);
    who = { id: BOSS.id, role: 'viewer' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/reports', payload: body })).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url: '/api/v1/bi/reports' })).statusCode).toBe(200);
    who = { id: BOSS.id, role: 'compliance' };
    expect((await app.inject({ method: 'GET', url: '/api/v1/bi/reports' })).statusCode).toBe(403);
    who = { id: BOSS.id, role: 'admin' };
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/reports', payload: body })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/reports', payload: { title: 'x' } })).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/reports/decide', payload: { id: 'x' } })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/metrics', payload: { code: 'revenue_total', name: 'Przychody' } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: '/api/v1/bi/metrics/values', payload: { code: 'revenue_total', period: '2026', value: 5 } })).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/api/v1/bi/metrics/values?code=revenue_total' })).statusCode).toBe(200);
    expect((await (await mk(undefined)).inject({ method: 'GET', url: '/api/v1/bi/reports' })).statusCode).toBe(409);
  });
  it('proces: jeden krok approval na intent.bi.report_publish; agenci z allowlisty narzedzi', () => {
    const proc = parse(readFileSync(resolve(ROOT, 'processes/bi-report.yaml'), 'utf8')) as { steps: { kind: string; intent_type?: string }[] };
    expect(proc.steps.filter((x) => x.kind === 'approval').map((x) => x.intent_type)).toEqual([BI_REPORT_PUBLISH_INTENT]);
    const allow = ['query_domain', 'vector_search', 'propose_intent', 'request_approval'];
    for (const f of ['bi-report-drafter', 'bi-metrics-keeper']) {
      const a = parse(readFileSync(resolve(ROOT, `agents/bi/${f}.yaml`), 'utf8')) as { max_autonomy: number; tools: string[] };
      expect(a.max_autonomy).toBe(1);
      for (const t of a.tools) expect(allow).toContain(t);
    }
  });
});
