import { randomUUID } from 'node:crypto';
import { parse, stringify } from 'yaml';
import type { ProcessDefinition, ProcessStore } from '../process/engine.js';
import type { Queryable } from '../safety/counter-store.js';
import {
  type AgentManifest,
  type AgentRecord,
  type AgentStatus,
  type ManifestRecord,
  type ProposalRecord,
  type TaskFilter,
  type TaskState,
  type TaskView,
} from './types.js';

export interface ManifestStore {
  /** Niezmienne wersje: ten sam hash co ostatnia wersja = ta sama wersja (created=false), inaczej version+1. */
  register(spec: AgentManifest, hash: string): Promise<ManifestRecord>;
  get(name: string, version?: number): Promise<ManifestRecord | undefined>;
}

export interface IdempotentResponse {
  requestHash: string;
  status: number;
  body: unknown;
}

export interface ControlPlaneState {
  addAgent(a: AgentRecord): Promise<void>;
  getAgent(id: string): Promise<AgentRecord | undefined>;
  setAgentStatus(id: string, status: AgentStatus): Promise<void>;
  addProposal(p: ProposalRecord): Promise<void>;
  getProposal(id: string): Promise<ProposalRecord | undefined>;
  decideProposal(id: string, status: 'approved' | 'rejected', by: string): Promise<void>;
  idemGet(scopeKey: string): Promise<IdempotentResponse | undefined>;
  idemPut(scopeKey: string, r: IdempotentResponse): Promise<void>;
}

export interface TaskReader {
  list(f: TaskFilter): Promise<{ items: TaskView[]; next?: { at: string; id: string } }>;
}

export class InMemoryManifestStore implements ManifestStore {
  private readonly rows: ManifestRecord[] = [];
  async register(spec: AgentManifest, hash: string): Promise<ManifestRecord> {
    const same = this.rows.filter((r) => r.name === spec.name).sort((a, b) => b.version - a.version);
    const last = same[0];
    if (last && last.hash === hash) return { ...last, created: false };
    const rec: ManifestRecord = { id: randomUUID(), name: spec.name, version: (last?.version ?? 0) + 1, hash, maxAutonomy: spec.max_autonomy, spec, created: true };
    this.rows.push(rec);
    return { ...rec };
  }
  async get(name: string, version?: number): Promise<ManifestRecord | undefined> {
    const same = this.rows.filter((r) => r.name === name && (version === undefined || r.version === version)).sort((a, b) => b.version - a.version);
    return same[0] ? { ...same[0], created: false } : undefined;
  }
}

export class PgManifestStore implements ManifestStore {
  constructor(private readonly db: Queryable) {}
  private map(r: Record<string, unknown>, created: boolean): ManifestRecord {
    return {
      id: String(r['id']),
      name: String(r['name']),
      version: Number(r['version']),
      hash: String(r['hash']),
      maxAutonomy: Number(r['max_autonomy']),
      spec: r['spec'] as AgentManifest,
      created,
    };
  }
  async get(name: string, version?: number): Promise<ManifestRecord | undefined> {
    const { rows } = await this.db.query(
      `SELECT id, name, version, hash, max_autonomy, spec_yaml FROM agent_manifests WHERE name = $1 AND ($2::int IS NULL OR version = $2) ORDER BY version DESC LIMIT 1`,
      [name, version ?? null],
    );
    const r = rows[0];
    if (!r) return undefined;
    return this.map({ ...r, spec: parse(String(r['spec_yaml'])) }, false);
  }
  async register(spec: AgentManifest, hash: string): Promise<ManifestRecord> {
    // Kolizja (name, version) przy wyscigu konczy sie bledem UNIQUE; wywolujacy ponawia z Idempotency-Key.
    const last = await this.db.query(`SELECT id, name, version, hash, max_autonomy FROM agent_manifests WHERE name = $1 ORDER BY version DESC LIMIT 1`, [spec.name]);
    const l = last.rows[0];
    if (l && String(l['hash']) === hash) return { ...this.map(l, false), spec };
    const version = l ? Number(l['version']) + 1 : 1;
    const ins = await this.db.query(
      `INSERT INTO agent_manifests (name, version, spec_yaml, hash, max_autonomy) VALUES ($1, $2, $3, $4, $5) RETURNING id, name, version, hash, max_autonomy`,
      [spec.name, version, stringify(spec), hash, spec.max_autonomy],
    );
    return { ...this.map(ins.rows[0] as Record<string, unknown>, true), spec };
  }
}

export class InMemoryControlPlaneState implements ControlPlaneState {
  readonly agents = new Map<string, AgentRecord>();
  readonly proposals = new Map<string, ProposalRecord>();
  private readonly idem = new Map<string, IdempotentResponse>();
  async addAgent(a: AgentRecord): Promise<void> {
    this.agents.set(a.id, { ...a });
  }
  async getAgent(id: string): Promise<AgentRecord | undefined> {
    const a = this.agents.get(id);
    return a ? { ...a } : undefined;
  }
  async setAgentStatus(id: string, status: AgentStatus): Promise<void> {
    const a = this.agents.get(id);
    if (a) a.status = status;
  }
  async addProposal(p: ProposalRecord): Promise<void> {
    this.proposals.set(p.id, { ...p });
  }
  async getProposal(id: string): Promise<ProposalRecord | undefined> {
    const p = this.proposals.get(id);
    return p ? { ...p } : undefined;
  }
  async decideProposal(id: string, status: 'approved' | 'rejected', by: string): Promise<void> {
    const p = this.proposals.get(id);
    if (p) {
      p.status = status;
      p.decidedBy = by;
    }
  }
  async idemGet(k: string): Promise<IdempotentResponse | undefined> {
    return this.idem.get(k);
  }
  async idemPut(k: string, r: IdempotentResponse): Promise<void> {
    if (!this.idem.has(k)) this.idem.set(k, r);
  }
}

/** Stan plaszczyzny sterowania w Postgresie (migracja 0550): agenci-szkice, wnioski i odpowiedzi idempotentne przezywaja restart. */
export class PgControlPlaneState implements ControlPlaneState {
  constructor(private readonly db: Queryable) {}
  private mapAgent(r: Record<string, unknown>): AgentRecord {
    return {
      id: String(r['id']),
      manifestId: String(r['manifest_id']),
      manifestName: String(r['manifest_name']),
      manifestVersion: Number(r['manifest_version']),
      jobTitle: String(r['job_title']),
      department: r['department'] === null || r['department'] === undefined ? null : String(r['department']),
      style: (r['style'] ?? null) as AgentRecord['style'],
      status: String(r['status']) as AgentStatus,
      createdBy: String(r['created_by']),
    };
  }
  async addAgent(a: AgentRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO cp_agents (id, manifest_id, manifest_name, manifest_version, job_title, department, style, status, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, $9)`,
      [a.id, a.manifestId, a.manifestName, a.manifestVersion, a.jobTitle, a.department, a.style === null ? null : JSON.stringify(a.style), a.status, a.createdBy],
    );
  }
  async getAgent(id: string): Promise<AgentRecord | undefined> {
    const { rows } = await this.db.query(`SELECT * FROM cp_agents WHERE id = $1`, [id]);
    return rows[0] ? this.mapAgent(rows[0]) : undefined;
  }
  async setAgentStatus(id: string, status: AgentStatus): Promise<void> {
    await this.db.query(`UPDATE cp_agents SET status = $2 WHERE id = $1`, [id, status]);
  }
  async addProposal(p: ProposalRecord): Promise<void> {
    await this.db.query(
      `INSERT INTO cp_proposals (id, kind, payload, status, requested_by, decided_by) VALUES ($1, $2, $3::jsonb, $4, $5::jsonb, $6)`,
      [p.id, p.kind, JSON.stringify(p.payload), p.status, JSON.stringify(p.requestedBy), p.decidedBy],
    );
  }
  async getProposal(id: string): Promise<ProposalRecord | undefined> {
    const { rows } = await this.db.query(`SELECT id, kind, payload, status, requested_by, decided_by FROM cp_proposals WHERE id = $1`, [id]);
    const r = rows[0];
    if (!r) return undefined;
    return {
      id: String(r['id']),
      kind: String(r['kind']) as ProposalRecord['kind'],
      payload: r['payload'] as Record<string, unknown>,
      status: String(r['status']) as ProposalRecord['status'],
      requestedBy: r['requested_by'] as ProposalRecord['requestedBy'],
      decidedBy: r['decided_by'] === null || r['decided_by'] === undefined ? null : String(r['decided_by']),
    };
  }
  async decideProposal(id: string, status: 'approved' | 'rejected', by: string): Promise<void> {
    await this.db.query(`UPDATE cp_proposals SET status = $2, decided_by = $3 WHERE id = $1`, [id, status, by]);
  }
  async idemGet(scopeKey: string): Promise<IdempotentResponse | undefined> {
    const { rows } = await this.db.query(`SELECT request_hash, status, body FROM cp_idempotency WHERE scope_key = $1`, [scopeKey]);
    const r = rows[0];
    return r ? { requestHash: String(r['request_hash']), status: Number(r['status']), body: r['body'] } : undefined;
  }
  async idemPut(scopeKey: string, r: IdempotentResponse): Promise<void> {
    await this.db.query(
      `INSERT INTO cp_idempotency (scope_key, request_hash, status, body) VALUES ($1, $2, $3, $4::jsonb) ON CONFLICT (scope_key) DO NOTHING`,
      [scopeKey, r.requestHash, r.status, JSON.stringify(r.body ?? null)],
    );
  }
}

/** Zadania w pamieci (testy i tryb bez bazy); kolejnosc keyset: (available_at, id). */
export class InMemoryTaskReader implements TaskReader {
  readonly tasks: (TaskView & { payload?: unknown })[] = [];
  async list(f: TaskFilter): Promise<{ items: TaskView[]; next?: { at: string; id: string } }> {
    const sorted = this.tasks
      .filter((t) => (f.state === undefined || t.state === f.state) && (f.agentId === undefined || t.agent_id === f.agentId) && (f.type === undefined || t.type === f.type) && (f.instanceId === undefined || t.instance_id === f.instanceId))
      .sort((a, b) => (a.available_at === b.available_at ? a.id.localeCompare(b.id) : a.available_at.localeCompare(b.available_at)));
    const c = f.cursor;
    const after = c ? sorted.filter((t) => t.available_at > c.at || (t.available_at === c.at && t.id > c.id)) : sorted;
    const page = after.slice(0, f.limit + 1);
    const items: TaskView[] = page.slice(0, f.limit).map((t) => ({ id: t.id, instance_id: t.instance_id, agent_id: t.agent_id, type: t.type, state: t.state, taint: t.taint, available_at: t.available_at, attempts: t.attempts }));
    const last = items[items.length - 1];
    return page.length > f.limit && last ? { items, next: { at: last.available_at, id: last.id } } : { items };
  }
}

/** Odczyt z tabeli tasks. Payload celowo nie jest zwracany (moze zawierac dane osobowe). */
export class PgTaskReader implements TaskReader {
  constructor(private readonly db: Queryable) {}
  async list(f: TaskFilter): Promise<{ items: TaskView[]; next?: { at: string; id: string } }> {
    const { rows } = await this.db.query(
      `SELECT id, instance_id, agent_id, type, state, taint, available_at, attempts FROM tasks
        WHERE ($1::text IS NULL OR state = $1) AND ($2::uuid IS NULL OR agent_id = $2) AND ($3::text IS NULL OR type = $3)
          AND ($4::uuid IS NULL OR instance_id = $4)
          AND ($5::timestamptz IS NULL OR (available_at, id) > ($5::timestamptz, $6::uuid))
        ORDER BY available_at, id LIMIT $7`,
      [f.state ?? null, f.agentId ?? null, f.type ?? null, f.instanceId ?? null, f.cursor?.at ?? null, f.cursor?.id ?? null, f.limit + 1],
    );
    const views: TaskView[] = rows.map((r) => ({
      id: String(r['id']),
      instance_id: String(r['instance_id']),
      agent_id: r['agent_id'] === null || r['agent_id'] === undefined ? null : String(r['agent_id']),
      type: String(r['type']),
      state: String(r['state']) as TaskState,
      taint: String(r['taint']),
      available_at: r['available_at'] instanceof Date ? r['available_at'].toISOString() : String(r['available_at']),
      attempts: Number(r['attempts']),
    }));
    const items = views.slice(0, f.limit);
    const last = items[items.length - 1];
    return views.length > f.limit && last ? { items, next: { at: last.available_at, id: last.id } } : { items };
  }
}

/**
 * Opakowanie PgProcessStore: przed startem instancji zapewnia wiersz process_definitions (FK z process_instances).
 * Nowy wiersz jest NIEAKTYWNY (is_active=false), wiec silnik zdarzen go nie uruchamia z evt.*: API tylko startuje reczna instancje.
 */
export class EnsureDefinitionProcessStore implements ProcessStore {
  constructor(
    private readonly db: Queryable,
    private readonly inner: ProcessStore,
  ) {}
  definitions(): Promise<ProcessDefinition[]> {
    return this.inner.definitions();
  }
  async start(i: Parameters<ProcessStore['start']>[0]): ReturnType<ProcessStore['start']> {
    await this.db.query(
      `INSERT INTO process_definitions (id, name, version, dsl, is_active) VALUES ($1, $2, 1, $3::jsonb, false) ON CONFLICT DO NOTHING`,
      [i.definition.id, `${i.definition.name}`, JSON.stringify(i.definition.dsl)],
    );
    return this.inner.start(i);
  }
}
