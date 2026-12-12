import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AGENT, TASK, makeHarness, type Harness } from './helpers.js';
import { FORBIDDEN_TOOL_NAMES } from '../../src/mcp/index.js';

let h: Harness;
beforeEach(async () => {
  h = await makeHarness();
});
afterEach(async () => {
  await h.close();
});

const EXPECTED = ['query_domain', 'vector_search', 'propose_intent', 'request_approval', 'record_kpi_metric'];

describe('lista narzędzi wewnętrznego MCP', () => {
  it('zawiera dokładnie 5 narzędzi z §9 designu', async () => {
    const { tools } = await h.client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual([...EXPECTED].sort());
  });

  it('nie zawiera zakazanych narzędzi (execute_safe_sql, vault_fetch_secret, publish_event)', async () => {
    const { tools } = await h.client.listTools();
    const names = tools.map((t) => t.name);
    expect([...FORBIDDEN_TOOL_NAMES].sort()).toEqual(['execute_safe_sql', 'publish_event', 'vault_fetch_secret']);
    for (const bad of FORBIDDEN_TOOL_NAMES) expect(names).not.toContain(bad);
    expect(names.some((n) => /sql|vault|secret|publish/.test(n))).toBe(false);
  });

  it('każde narzędzie ma schemat obiektu bez dodatkowych pól i komplet metadanych', async () => {
    const { tools } = await h.client.listTools();
    for (const t of tools) {
      expect(t.inputSchema.type).toBe('object');
      expect(t.inputSchema['additionalProperties']).toBe(false);
      const meta = (t._meta as { acos?: Record<string, unknown> } | undefined)?.acos;
      expect(meta, t.name).toBeDefined();
      expect(typeof meta!['readOnly']).toBe('boolean');
      expect(typeof meta!['idempotent']).toBe('boolean');
      expect(typeof meta!['requiresApproval']).toBe('boolean');
      expect(meta!['compensatedBy'] === null || typeof meta!['compensatedBy'] === 'string').toBe(true);
    }
  });

  it('metadane: narzędzia odczytu są readOnly, propose_intent wymaga zatwierdzenia', async () => {
    const { tools } = await h.client.listTools();
    const m = (n: string) => (tools.find((t) => t.name === n)!._meta as { acos: Record<string, unknown> }).acos;
    expect(m('query_domain')).toMatchObject({ readOnly: true, idempotent: true, requiresApproval: false });
    expect(m('vector_search')).toMatchObject({ readOnly: true, idempotent: true });
    expect(m('propose_intent')).toMatchObject({ readOnly: false, idempotent: true, requiresApproval: true });
    expect(m('request_approval')).toMatchObject({ readOnly: false, idempotent: true });
  });

  it('wywołanie nieznanego (zakazanego) narzędzia zwraca Actionable Error NOT_FOUND', async () => {
    const r = await h.call('publish_event', { subject: 'cmd.email.send' });
    expect(r.isError).toBe(true);
    expect(r.body['code']).toBe('NOT_FOUND');
    expect(h.publisher.published).toHaveLength(0);
  });
});

describe('query_domain', () => {
  it('wykonuje nazwane zapytanie i zwraca wiersze oraz źródło taint', async () => {
    const r = await h.call('query_domain', { name: 'task_status', params: { task_id: TASK } });
    expect(r.isError).toBe(false);
    expect(r.body['rows']).toEqual([{ task_id: TASK, state: 'running' }]);
    expect(r.body['taint_source']).toBe('system:db.tasks');
  });

  it('odrzuca surowy SQL i nieznane zapytania jako VALIDATION_FAILED', async () => {
    const sql = await h.call('query_domain', { name: 'task_status', params: { task_id: TASK }, sql: 'SELECT 1' });
    expect(sql.isError).toBe(true);
    expect(sql.body['code']).toBe('VALIDATION_FAILED');
    const unknown = await h.call('query_domain', { name: 'DROP TABLE', params: {} });
    expect(unknown.body['code']).toBe('VALIDATION_FAILED');
    expect(String(unknown.body['fix_hint'])).not.toHaveLength(0);
  });

  it('waliduje parametry zapytania (field_errors)', async () => {
    const r = await h.call('query_domain', { name: 'task_status', params: { task_id: 'nie-uuid' } });
    expect(r.isError).toBe(true);
    expect(r.body['code']).toBe('VALIDATION_FAILED');
    expect(Array.isArray(r.body['field_errors'])).toBe(true);
  });
});

describe('vector_search', () => {
  it('kontrakt działa na pustym indeksie (do M5)', async () => {
    const r = await h.call('vector_search', { query: 'regulamin zwrotów', domain: 'sprzedaz', limit: 5, min_similarity: 0.7 });
    expect(r.isError).toBe(false);
    expect(r.body['results']).toEqual([]);
    expect(r.body['taint_source']).toBe('system:vector_index');
  });
});

describe('propose_intent', () => {
  const base = {
    type: 'intent.email.draft_reply',
    task_id: TASK,
    idempotency_key: 'task-1:step-3',
    taint_sources: ['external:inbox'],
    payload: { thread: 't-1' },
  };

  it('publikuje intent.* z aktorem z tokenu i taint wyliczonym ze źródeł', async () => {
    const r = await h.call('propose_intent', base);
    expect(r.isError).toBe(false);
    expect(h.publisher.published).toHaveLength(1);
    const { subject, envelope } = h.publisher.published[0]!;
    expect(subject).toBe('intent.email.draft_reply');
    expect(envelope.type).toBe('intent.email.draft_reply');
    expect(envelope.actor).toEqual({ kind: 'agent', id: AGENT });
    expect(envelope.taint.level).toBe('untrusted');
    expect(envelope.taint.sources).toContain('external:inbox');
    expect(envelope.idempotency_key).toBe('task-1:step-3');
    expect(r.body['intent_id']).toBe(envelope.id.replace('urn:uuid:', ''));
    expect(r.body['taint_level']).toBe('untrusted');
  });

  it('taint nie może być podniesiony: zaufane źródła + agent daje internal', async () => {
    const r = await h.call('propose_intent', { ...base, taint_sources: ['human:u1'] });
    expect(r.isError).toBe(false);
    expect(h.publisher.published[0]!.envelope.taint.level).toBe('internal');
  });

  // Audyt M6-T01, F-02: taint liczy serwer z faktycznie odczytanych zrodel, nie deklaracja agenta.
  it('agent nie moze pominac zrodla untrusted odczytanego przez query_domain', async () => {
    const q = await h.call('query_domain', { name: 'inbox_message', params: { id: 'm-1' } });
    expect(q.isError).toBe(false);
    const r = await h.call('propose_intent', { ...base, taint_sources: ['human:u1'] });
    expect(r.isError).toBe(false);
    const env = h.publisher.published[0]!.envelope;
    expect(env.taint.level).toBe('untrusted');
    expect(env.taint.sources).toContain('external:inbox');
    expect(r.body['taint_level']).toBe('untrusted');
  });

  it('F-33: ledger taint we wspolnym magazynie przezywa nowa instancje serwera', async () => {
    const { MemoryTaintLedgerStore } = await import('../../src/mcp/tools.js');
    const shared = new MemoryTaintLedgerStore();
    const h1 = await makeHarness({ taintLedger: shared });
    await h1.call('query_domain', { name: 'inbox_message', params: { id: 'm-1' } });
    const h2 = await makeHarness({ taintLedger: shared });
    const r = await h2.call('propose_intent', { ...base, taint_sources: ['human:u1'] });
    expect(r.isError).toBe(false);
    expect(h2.publisher.published[0]!.envelope.taint.sources).toContain('external:inbox');
    await h1.close();
    await h2.close();
  });

  it('nigdy nie publikuje cmd.* ani nieznanych intencji', async () => {
    for (const type of ['cmd.email.send', 'evt.task.step', 'intent.nieznana.akcja', 'audit']) {
      const r = await h.call('propose_intent', { ...base, type });
      expect(r.isError, type).toBe(true);
      expect(r.body['code'], type).toBe('VALIDATION_FAILED');
    }
    expect(h.publisher.published).toHaveLength(0);
  });

  it('aktora i koperty nie da się podać w argumentach (strict)', async () => {
    const r = await h.call('propose_intent', { ...base, actor: { kind: 'system', id: 'x' } });
    expect(r.isError).toBe(true);
    expect(r.body['code']).toBe('VALIDATION_FAILED');
    expect(h.publisher.published).toHaveLength(0);
  });

  it('wymaga co najmniej jednego źródła taint', async () => {
    const r = await h.call('propose_intent', { ...base, taint_sources: [] });
    expect(r.isError).toBe(true);
    expect(r.body['code']).toBe('VALIDATION_FAILED');
  });

  it('awaria magistrali daje UNAVAILABLE (retryable)', async () => {
    h.publisher.failWith = 'NATS niedostępny';
    const r = await h.call('propose_intent', base);
    expect(r.isError).toBe(true);
    expect(r.body['code']).toBe('UNAVAILABLE');
    expect(r.body['retryable']).toBe(true);
  });
});

describe('request_approval i record_kpi_metric', () => {
  it('request_approval przekazuje agenta z tokenu do portu zatwierdzeń', async () => {
    const r = await h.call('request_approval', { task_id: TASK, reason: 'Płatność powyżej limitu' });
    expect(r.isError).toBe(false);
    expect(r.body['approval_id']).toBe('33333333-3333-4333-8333-333333333333');
    expect(h.approvals.requested[0]).toMatchObject({ agentId: AGENT, taskId: TASK });
  });

  it('record_kpi_metric zapisuje metrykę z agentem z tokenu i odrzuca nieznane metryki', async () => {
    const ok = await h.call('record_kpi_metric', { task_id: TASK, metric: 'tokens_used', value: 1200, unit: 'tokens' });
    expect(ok.isError).toBe(false);
    expect(h.kpis[0]).toMatchObject({ agentId: AGENT, metric: 'tokens_used', value: 1200 });
    const bad = await h.call('record_kpi_metric', { task_id: TASK, metric: 'sekret', value: 1, unit: 'x' });
    expect(bad.body['code']).toBe('VALIDATION_FAILED');
  });
});
