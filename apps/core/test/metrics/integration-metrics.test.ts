import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Fastify from 'fastify';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { IntegrationMetrics, PgLastSuccessReader, registerMetricsExposition, TelephonyMetrics } from '../../src/metrics/index.js';
import { KsefExportService } from '../../src/p2p/ksef-export/service.js';
import type { KsefExportStore, RunRecord } from '../../src/p2p/ksef-export/store.js';

const root = resolve(__dirname, '../../../..');

describe('IntegrationMetrics', () => {
  it('liczy uruchomienia i bledy KSeF oraz ustawia znacznik sukcesu', () => {
    const m = new IntegrationMetrics();
    m.recordKsefRun('failed', 1_000, 'RATE_LIMITED');
    m.recordKsefRun('ok', 5_000_000);
    expect(m.get('ksef_export_runs_total', { status: 'failed' })).toBe(1);
    expect(m.get('ksef_export_errors_total', { code: 'RATE_LIMITED' })).toBe(1);
    expect(m.gauge('ksef_export_last_success_timestamp_seconds')).toBe(5000);
    const out = m.render();
    expect(out).toContain('ksef_export_errors_total{code="RATE_LIMITED"} 1');
    expect(out).toContain('ksef_export_last_success_timestamp_seconds 5000');
    expect(out).toContain('# TYPE erp_import_errors_total counter');
  });

  it('liczy import ERP', () => {
    const m = new IntegrationMetrics();
    m.recordErpImport('failed', 1, 'schema');
    m.recordErpImport('ok', 2_000);
    expect(m.get('erp_import_errors_total', { reason: 'schema' })).toBe(1);
    expect(m.gauge('erp_import_last_success_timestamp_seconds')).toBe(2);
  });

  it('serwis eksportu raportuje sukces i blad', async () => {
    const runs: RunRecord[] = [];
    const store = {
      hasRunningSince: async () => false,
      lastSuccessfulTo: async () => null,
      startRun: async () => 'r1',
      tryStartRun: async () => 'r1',
      saveInvoices: async () => ({ imported: 0, duplicates: 0 }),
      finishRun: async () => undefined,
      recentRuns: async () => runs.concat([{ id: 'r1' } as unknown as RunRecord]),
      getRun: async (id: string) => ({ id } as unknown as RunRecord),
    } as unknown as KsefExportStore;
    const metrics = new IntegrationMetrics();
    const clock = { now: () => new Date(Date.UTC(2026, 11, 1, 8)), nowMs: () => Date.UTC(2026, 11, 1, 8) };
    const okSvc = new KsefExportService({ clock, store, metrics, runner: async () => ({ run: async () => ({ exports: 0, invoices: [], metadata: [] }) as never }) });
    await okSvc.runOnce();
    const badSvc = new KsefExportService({ clock, store, metrics, runner: async () => { throw new Error('x'); } });
    await badSvc.runOnce();
    expect(metrics.get('ksef_export_runs_total', { status: 'ok' })).toBe(1);
    expect(metrics.get('ksef_export_errors_total', { code: 'EXPORT_FAILED' })).toBe(1);
    expect(metrics.gauge('ksef_export_last_success_timestamp_seconds')).toBe(Date.UTC(2026, 11, 1, 8) / 1000);
  });
});

describe('seedLastSuccess (znacznik po restarcie)', () => {
  it('ustawia znaczniki z bazy, pomija brak biegu i nie cofa nowszej wartosci', async () => {
    const m = new IntegrationMetrics();
    m.setGauge('erp_import_last_success_timestamp_seconds', 9_000);
    await m.seedLastSuccess({ ksefLastSuccessMs: async () => 5_000_500, erpLastSuccessMs: async () => 2_000_000 });
    expect(m.gauge('ksef_export_last_success_timestamp_seconds')).toBe(5000);
    expect(m.gauge('erp_import_last_success_timestamp_seconds')).toBe(9000);
    const empty = new IntegrationMetrics();
    await empty.seedLastSuccess({ ksefLastSuccessMs: async () => null, erpLastSuccessMs: async () => null });
    expect(empty.gauge('ksef_export_last_success_timestamp_seconds')).toBeUndefined();
  });

  it('blad odczytu nie przerywa startu', async () => {
    const m = new IntegrationMetrics();
    await m.seedLastSuccess({ ksefLastSuccessMs: async () => { throw new Error('db'); }, erpLastSuccessMs: async () => 3_000 });
    expect(m.gauge('ksef_export_last_success_timestamp_seconds')).toBeUndefined();
    expect(m.gauge('erp_import_last_success_timestamp_seconds')).toBe(3);
  });

  it('PgLastSuccessReader czyta tylko status ok z obu tabel', async () => {
    const sqls: string[] = [];
    const db = { query: async (t: string) => { sqls.push(t); return { rows: [{ t: t.includes('ksef') ? new Date(7_000_000) : '1970-01-01T00:00:08.000Z' }] }; } };
    const r = new PgLastSuccessReader(db);
    expect(await r.ksefLastSuccessMs()).toBe(7_000_000);
    expect(await r.erpLastSuccessMs()).toBe(8_000);
    expect(sqls.every((q) => q.includes("status = 'ok'"))).toBe(true);
    expect(await new PgLastSuccessReader({ query: async () => ({ rows: [{ t: null }] }) }).erpLastSuccessMs()).toBeNull();
  });
});

describe('GET /metrics', () => {
  it('bez tokenu trasa nie istnieje, z tokenem wymaga Bearer', async () => {
    const off = Fastify();
    expect(registerMetricsExposition(off, undefined, [])).toBe(false);
    const app = Fastify();
    const t = new TelephonyMetrics();
    t.inc('telephony_sent_total', { channel: 'sms-http', provider: 'p' });
    expect(registerMetricsExposition(app, 's3cret', [t, new IntegrationMetrics()])).toBe(true);
    expect((await app.inject({ method: 'GET', url: '/metrics' })).statusCode).toBe(401);
    expect((await app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer zle' } })).statusCode).toBe(401);
    const ok = await app.inject({ method: 'GET', url: '/metrics', headers: { authorization: 'Bearer s3cret' } });
    expect(ok.statusCode).toBe(200);
    expect(ok.body).toContain('telephony_sent_total{channel="sms-http",provider="p"} 1');
    expect(ok.body).toContain('ksef_export_runs_total');
  });
});

interface Rule { alert?: string; expr?: string; for?: string; labels?: Record<string, string>; annotations?: Record<string, string> }
interface Group { name: string; rules: Rule[] }

describe('reguly alertow Prometheus', () => {
  const file = resolve(root, 'infra/prometheus/rules/acos-integrations.yml');
  const doc = parse(readFileSync(file, 'utf8')) as { groups: Group[] };
  const rules = doc.groups.flatMap((g) => g.rules);

  it('ma grupy i reguly z wymaganymi polami', () => {
    expect(doc.groups.length).toBeGreaterThan(0);
    for (const r of rules) {
      expect(r.alert, 'alert').toMatch(/^[A-Za-z][A-Za-z0-9_]*$/);
      expect(typeof r.expr).toBe('string');
      expect(r.expr!.length).toBeGreaterThan(0);
      expect(r.labels?.['severity']).toMatch(/^(warning|critical)$/);
      expect(r.annotations?.['summary']).toBeTruthy();
      expect(r.annotations?.['description']).toBeTruthy();
    }
  });

  it('nie ma duplikatow nazw alertow ani grup', () => {
    const names = rules.map((r) => r.alert);
    expect(new Set(names).size).toBe(names.length);
    const groups = doc.groups.map((g) => g.name);
    expect(new Set(groups).size).toBe(groups.length);
  });

  it('pokrywa wymagane scenariusze i uzywa istniejacych metryk', () => {
    const names = rules.map((r) => r.alert);
    for (const a of ['KsefExportErrors', 'KsefExportRateLimited', 'KsefExportNoSuccessInWorkWindow', 'ErpImportErrors', 'TelephonySendErrors', 'TelephonyNoDlr']) expect(names).toContain(a);
    const known = new Set(Object.keys(JSON.parse(JSON.stringify({}))).concat(
      new IntegrationMetrics().render().match(/^# TYPE (\S+)/gm)!.map((l) => l.slice(7).split(' ')[0]!),
      new TelephonyMetrics().render().match(/^# TYPE (\S+)/gm)!.map((l) => l.slice(7).split(' ')[0]!),
    ));
    for (const r of rules) {
      for (const metric of r.expr!.match(/\b(?:ksef|erp|telephony)_[a-z_]+/g) ?? []) expect(known.has(metric), `${r.alert}: ${metric}`).toBe(true);
    }
  });

  it('runbooki wskazane w opisach istnieja', () => {
    for (const r of rules) {
      const m = r.annotations!['description']!.match(/docs\/runbooks\/[a-z-]+\.md/);
      if (m) expect(() => readFileSync(resolve(root, m[0]), 'utf8')).not.toThrow();
    }
  });
});

describe('panel Grafana', () => {
  it('jest poprawnym JSON z panelami i zapytaniami', () => {
    const d = JSON.parse(readFileSync(resolve(root, 'infra/grafana/dashboards/acos-integrations.json'), 'utf8')) as { uid: string; panels: Array<{ id: number; targets: Array<{ expr: string }> }> };
    expect(d.uid).toBe('acos-integrations');
    const ids = d.panels.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const p of d.panels) for (const t of p.targets) expect(t.expr.length).toBeGreaterThan(0);
  });
});
