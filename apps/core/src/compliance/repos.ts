import type { Queryable } from '../safety/counter-store.js';

// M1-T13: repozytoria rejestru zgodnosci. Wszystkie pola tekstowe to opisy czynnosci
// i nazwy firm (rejestr art. 30 RODO), nie dane osobowe.

export type RiskClass = 'minimal' | 'limited' | 'high' | 'unacceptable';
export type ProviderName = 'codix' | 'gemini' | 'ollama' | 'anthropic';

export interface AiSystemRow {
  id: string;
  name: string;
  version: number;
  purpose: string;
  riskClass: RiskClass;
  provider: ProviderName;
  updatedAt: Date;
}

export interface RopaEntryRow {
  id: string;
  systemId: string;
  purpose: string;
  categories: string[];
  legalBasis: string;
  retention: string;
  processors: string[];
  updatedAt: Date;
}

export interface ProcessorRow {
  id: string;
  name: string;
  dpaSignedAt: string | null;
  country: string;
  scope: 'llm' | 'hosting' | 'other';
  transferBasis: string | null;
}

export interface IncidentRow {
  id: string;
  kind: 'data_breach' | 'unauthorized_use' | 'other';
  severity: 'low' | 'medium' | 'high';
  detectedAt: Date;
  status: 'open' | 'closed';
}

export interface StatutoryDeadlineRow {
  id: string;
  incidentId: string;
  dueAt: Date;
  kind: 'notify_uodo' | 'notify_subjects' | 'internal_review';
  tz: string;
}

export interface AiSystemInput {
  name: string;
  version?: number;
  purpose: string;
  riskClass: RiskClass;
  provider: ProviderName;
}

export interface RopaEntryInput {
  systemId: string;
  purpose: string;
  categories: string[];
  legalBasis: string;
  retention: string;
  processors: string[];
}

export interface ProcessorInput {
  name: string;
  dpaSignedAt: string | null;
  country: string;
  scope: 'llm' | 'hosting' | 'other';
}

export interface AiSystemRepo {
  create(input: AiSystemInput): Promise<AiSystemRow>;
  update(id: string, patch: { purpose?: string; version?: number }): Promise<AiSystemRow | null>;
  list(): Promise<AiSystemRow[]>;
  find(id: string): Promise<AiSystemRow | null>;
}

export interface RopaRepo {
  create(input: RopaEntryInput): Promise<RopaEntryRow>;
  list(): Promise<RopaEntryRow[]>;
}

export interface ProcessorRepo {
  create(input: ProcessorInput): Promise<ProcessorRow>;
  markDpaSigned(id: string, dpaSignedAt: string): Promise<ProcessorRow | null>;
  list(): Promise<ProcessorRow[]>;
}

export interface AgentRegisterLinkRepo {
  // Ustawia powiazanie agenta z pozycja rejestru ai_systems.
  link(agentId: string, systemId: string): Promise<void>;
  linkedSystem(agentId: string): Promise<string | null>;
}

// ---------------------------------------------------------------------------
// Implementacje Pg (core dziala na pg Pool przez Queryable, jak policy/safety).
// ---------------------------------------------------------------------------

const asSystem = (r: Record<string, unknown>): AiSystemRow => ({
  id: String(r['id']),
  name: String(r['name']),
  version: Number(r['version']),
  purpose: String(r['purpose']),
  riskClass: r['risk_class'] as RiskClass,
  provider: r['provider'] as ProviderName,
  updatedAt: r['updated_at'] as Date,
});

const asRopa = (r: Record<string, unknown>): RopaEntryRow => ({
  id: String(r['id']),
  systemId: String(r['system_id']),
  purpose: String(r['purpose']),
  categories: JSON.parse(String(r['categories'])) as string[],
  legalBasis: String(r['legal_basis']),
  retention: String(r['retention']),
  processors: JSON.parse(String(r['processors'])) as string[],
  updatedAt: r['updated_at'] as Date,
});

const asProcessor = (r: Record<string, unknown>): ProcessorRow => ({
  id: String(r['id']),
  name: String(r['name']),
  dpaSignedAt: (r['dpa_signed_at'] as string | null) ?? null,
  country: String(r['country']),
  scope: r['scope'] as ProcessorRow['scope'],
  transferBasis: (r['transfer_basis'] as string | null) ?? null,
});

export class PgAiSystemRepo implements AiSystemRepo {
  constructor(private readonly db: Queryable) {}

  async create(input: AiSystemInput): Promise<AiSystemRow> {
    const res = await this.db.query(
      `INSERT INTO ai_systems (name, version, purpose, risk_class, provider)
       VALUES ($1, $2, $3, $4, $5) RETURNING id, name, version, purpose, risk_class, provider, updated_at`,
      [input.name, input.version ?? 1, input.purpose, input.riskClass, input.provider],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis systemu AI nie zwrocil wiersza.');
    return asSystem(r);
  }

  async update(id: string, patch: { purpose?: string; version?: number }): Promise<AiSystemRow | null> {
    const res = await this.db.query(
      `UPDATE ai_systems SET purpose = COALESCE($2, purpose), version = COALESCE($3, version), updated_at = now()
       WHERE id = $1 RETURNING id, name, version, purpose, risk_class, provider, updated_at`,
      [id, patch.purpose ?? null, patch.version ?? null],
    );
    const r = res.rows[0];
    return r ? asSystem(r) : null;
  }

  async list(): Promise<AiSystemRow[]> {
    const res = await this.db.query(
      `SELECT id, name, version, purpose, risk_class, provider, updated_at FROM ai_systems ORDER BY name, version`,
    );
    return res.rows.map(asSystem);
  }

  async find(id: string): Promise<AiSystemRow | null> {
    const res = await this.db.query(
      `SELECT id, name, version, purpose, risk_class, provider, updated_at FROM ai_systems WHERE id = $1`,
      [id],
    );
    const r = res.rows[0];
    return r ? asSystem(r) : null;
  }
}

export class PgRopaRepo implements RopaRepo {
  constructor(private readonly db: Queryable) {}

  async create(input: RopaEntryInput): Promise<RopaEntryRow> {
    const res = await this.db.query(
      `INSERT INTO ropa_entries (system_id, purpose, categories, legal_basis, retention, processors)
       VALUES ($1, $2, $3::jsonb, $4, $5, $6::jsonb)
       RETURNING id, system_id, purpose, categories, legal_basis, retention, processors, updated_at`,
      [input.systemId, input.purpose, JSON.stringify(input.categories), input.legalBasis, input.retention, JSON.stringify(input.processors)],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis ROPA nie zwrocil wiersza.');
    return asRopa(r);
  }

  async list(): Promise<RopaEntryRow[]> {
    const res = await this.db.query(
      `SELECT id, system_id, purpose, categories, legal_basis, retention, processors, updated_at
       FROM ropa_entries ORDER BY updated_at DESC`,
    );
    return res.rows.map(asRopa);
  }
}

export class PgProcessorRepo implements ProcessorRepo {
  constructor(private readonly db: Queryable) {}

  async create(input: ProcessorInput): Promise<ProcessorRow> {
    if (input.name.trim() === '') throw new Error('Nazwa dostawcy jest wymagana.');
    if (input.country.trim() === '') throw new Error('Kraj dostawcy jest wymagany.');
    const res = await this.db.query(
      `INSERT INTO processors (name, dpa_signed_at, country, scope)
       VALUES ($1, $2, $3, $4)
       RETURNING id, name, dpa_signed_at, country, scope, transfer_basis`,
      [input.name, input.dpaSignedAt, input.country, input.scope],
    );
    const r = res.rows[0];
    if (!r) throw new Error('Zapis dostawcy nie zwrocil wiersza.');
    return asProcessor(r);
  }

  async markDpaSigned(id: string, dpaSignedAt: string): Promise<ProcessorRow | null> {
    const res = await this.db.query(
      `UPDATE processors SET dpa_signed_at = $2, updated_at = now() WHERE id = $1
       RETURNING id, name, dpa_signed_at, country, scope, transfer_basis`,
      [id, dpaSignedAt],
    );
    const r = res.rows[0];
    return r ? asProcessor(r) : null;
  }

  async list(): Promise<ProcessorRow[]> {
    const res = await this.db.query(`SELECT id, name, dpa_signed_at, country, scope, transfer_basis FROM processors ORDER BY name`);
    return res.rows.map(asProcessor);
  }
}

export class PgAgentRegisterLinkRepo implements AgentRegisterLinkRepo {
  constructor(private readonly db: Queryable) {}

  async link(agentId: string, systemId: string): Promise<void> {
    await this.db.query(`UPDATE agents SET ai_system_id = $2 WHERE id = $1`, [agentId, systemId]);
  }

  async linkedSystem(agentId: string): Promise<string | null> {
    const res = await this.db.query(`SELECT ai_system_id FROM agents WHERE id = $1`, [agentId]);
    const r = res.rows[0];
    return (r?.['ai_system_id'] as string | null) ?? null;
  }
}
