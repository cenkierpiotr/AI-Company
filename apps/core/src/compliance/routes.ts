import { createError, toHttp, type ActionableError, type AuditSink } from '@acos/contracts';
import { randomUUID } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import type { AdminIdentity } from '../safety/routes.js';
import { agentActivationCheck } from './ai-register.js';
import { ropaToCsv } from './ropa-csv.js';
import type {
  AiSystemInput,
  AiSystemRepo,
  ProcessorInput,
  ProcessorRepo,
  RopaEntryInput,
  RopaRepo,
} from './repos.js';

// M1-T13: ekrany admina rejestru zgodnosci (CRUD + eksport CSV). Tylko rola admin:
// zmiany rejestru to decyzje administratora, kazda zapisana w audycie (bez tresci pol).

export interface ComplianceRepos {
  systems: AiSystemRepo;
  ropa: RopaRepo;
  processors: ProcessorRepo;
}

export interface ComplianceRouteDeps {
  repos: ComplianceRepos;
  audit: AuditSink;
  // Uwierzytelnienie dostarcza aplikacja (user_accounts.role); undefined = brak.
  authenticate(req: FastifyRequest): Promise<AdminIdentity | undefined>;
}

const SystemSchema = z
  .object({
    name: z.string().min(1).max(200),
    version: z.number().int().min(1).max(9999).optional(),
    purpose: z.string().min(1).max(2000),
    risk_class: z.enum(['minimal', 'limited', 'high', 'unacceptable']),
    provider: z.enum(['codix', 'gemini', 'ollama']),
  })
  .strict();

const SystemPatchSchema = z
  .object({ purpose: z.string().min(1).max(2000).optional(), version: z.number().int().min(1).max(9999).optional() })
  .strict();

const RopaSchema = z
  .object({
    system_id: z.string().uuid(),
    purpose: z.string().min(1).max(2000),
    categories: z.array(z.string().min(1).max(200)).min(1),
    legal_basis: z.string().min(1).max(500),
    retention: z.string().min(1).max(500),
    processors: z.array(z.string().min(1).max(200)),
  })
  .strict();

const ProcessorSchema = z
  .object({
    name: z.string().min(1).max(200),
    dpa_signed_at: z.string().min(4).max(40).nullable(),
    country: z.string().min(2).max(2),
    scope: z.enum(['llm', 'hosting', 'other']),
  })
  .strict();

const LinkSchema = z.object({ system_id: z.string().uuid().nullable() }).strict();

function send(reply: FastifyReply, e: ActionableError): FastifyReply {
  const h = toHttp(e);
  return reply.code(h.status).headers(h.headers).send(h.body);
}

function fieldErrors(reply: FastifyReply, cid: string, parsed: { success: false; error: z.ZodError }): FastifyReply {
  return send(
    reply,
    createError({
      code: 'VALIDATION_FAILED',
      message: 'Niepoprawne dane rejestru zgodnosci.',
      correlation_id: cid,
      field_errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || '(body)', message: i.message })),
    }),
  );
}

export function registerComplianceAdminRoutes(app: FastifyInstance, deps: ComplianceRouteDeps): void {
  const { systems, ropa, processors } = deps.repos;

  // Guard: uwierzytelnienie + rola admin. Zwraca tozsamosc (id z audytem) albo undefined po odpowiedzi.
  const guard = async (req: FastifyRequest, reply: FastifyReply): Promise<AdminIdentity | undefined> => {
    const cid = randomUUID();
    const who = await deps.authenticate(req);
    if (!who) {
      send(reply, createError({ code: 'UNAUTHENTICATED', message: 'Brak uwierzytelnienia.', correlation_id: cid }));
      return undefined;
    }
    if (who.role !== 'admin') {
      send(reply, createError({ code: 'FORBIDDEN', message: 'Rejestr zgodnosci wymaga roli admin.', correlation_id: cid }));
      return undefined;
    }
    return who;
  };

  app.get('/api/v1/compliance/systems', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return reply.code(200).send({ systems: (await systems.list()).map(systemJson) });
  });

  app.post('/api/v1/compliance/systems', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = SystemSchema.safeParse(req.body);
    if (!parsed.success) return fieldErrors(reply, cid, parsed);
    const b = parsed.data;
    const input: AiSystemInput = {
      name: b.name,
      version: b.version,
      purpose: b.purpose,
      riskClass: b.risk_class,
      provider: b.provider,
    };
    try {
      const created = await systems.create(input);
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'compliance.system_created',
        meta: { system_id: created.id, risk_class: created.riskClass },
      });
      return reply.code(201).send(systemJson(created));
    } catch (e) {
      return send(reply, createError({ code: 'CONFLICT', message: errMessage(e), correlation_id: cid }));
    }
  });

  app.patch('/api/v1/compliance/systems/:id', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = SystemPatchSchema.safeParse(req.body);
    if (!parsed.success) return fieldErrors(reply, cid, parsed);
    const id = (req.params as { id: string }).id;
    const updated = await systems.update(id, parsed.data);
    if (!updated) return send(reply, createError({ code: 'NOT_FOUND', message: 'Pozycja rejestru nie istnieje.', correlation_id: cid }));
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'compliance.system_updated',
      meta: { system_id: id },
    });
    return reply.code(200).send(systemJson(updated));
  });

  app.post('/api/v1/compliance/ropa', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = RopaSchema.safeParse(req.body);
    if (!parsed.success) return fieldErrors(reply, cid, parsed);
    const b = parsed.data;
    if (!(await systems.find(b.system_id))) {
      return send(reply, createError({ code: 'NOT_FOUND', message: 'Pozycja rejestru ai_systems nie istnieje.', correlation_id: cid }));
    }
    const input: RopaEntryInput = {
      systemId: b.system_id,
      purpose: b.purpose,
      categories: b.categories,
      legalBasis: b.legal_basis,
      retention: b.retention,
      processors: b.processors,
    };
    const created = await ropa.create(input);
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'compliance.ropa_created',
      meta: { ropa_id: created.id, system_id: b.system_id },
    });
    return reply.code(201).send(ropaJson(created));
  });

  app.get('/api/v1/compliance/ropa', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return reply.code(200).send({ ropa: (await ropa.list()).map(ropaJson) });
  });

  app.post('/api/v1/compliance/processors', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = ProcessorSchema.safeParse(req.body);
    if (!parsed.success) return fieldErrors(reply, cid, parsed);
    const b = parsed.data;
    const input: ProcessorInput = { name: b.name, dpaSignedAt: b.dpa_signed_at, country: b.country.toUpperCase(), scope: b.scope };
    try {
      const created = await processors.create(input);
      await deps.audit.append({
        actor: { kind: 'human', id: who.id },
        action: 'compliance.processor_created',
        meta: { processor_id: created.id, dpa_signed: created.dpaSignedAt !== null },
      });
      return reply.code(201).send(processorJson(created));
    } catch (e) {
      return send(reply, createError({ code: 'CONFLICT', message: errMessage(e), correlation_id: cid }));
    }
  });

  app.get('/api/v1/compliance/processors', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    return reply.code(200).send({ processors: (await processors.list()).map(processorJson) });
  });

  // Eksport rejestru ROPA do CSV: odczyt, format text/csv (separator srednik).
  app.get('/api/v1/compliance/ropa.csv', async (req, reply) => {
    if (!(await guard(req, reply))) return reply;
    const csv = ropaToCsv(await ropa.list());
    return reply
      .code(200)
      .header('content-type', 'text/csv; charset=utf-8')
      .header('content-disposition', 'attachment; filename="ropa.csv"')
      .header('cache-control', 'no-store')
      .send(csv);
  });

  // Powiazanie agenta z pozycja rejestru: bez wpisu odmowa AI_SYSTEM_NOT_REGISTERED.
  app.post('/api/v1/compliance/agents/:id/link', async (req, reply) => {
    const who = await guard(req, reply);
    if (!who) return reply;
    const cid = randomUUID();
    const parsed = LinkSchema.safeParse(req.body);
    if (!parsed.success) return fieldErrors(reply, cid, parsed);
    const agentId = (req.params as { id: string }).id;
    const register = {
      linkedSystem: async () => null,
      systemExists: async (systemId: string): Promise<boolean> => (await systems.find(systemId)) !== null,
      linkAgent: async (): Promise<void> => undefined,
      updateAgentStatus: async (): Promise<void> => undefined,
    };
    const result = await agentActivationCheck(register, { agentId, systemId: parsed.data.system_id });
    if (!result.ok) return send(reply, result.error);
    await deps.audit.append({
      actor: { kind: 'human', id: who.id },
      action: 'compliance.agent_linked',
      meta: { agent_id: agentId, system_id: parsed.data.system_id },
    });
    return reply.code(200).send({ ok: true, agent_id: agentId, system_id: parsed.data.system_id });
  });
}

const errMessage = (e: unknown): string => (e instanceof Error ? e.message : 'Zapis rejestru nie powiodl sie.');

// API mowi w snake_case (konwencja calego API), repozytoria trzymaja camelCase.
function systemJson(r: { id: string; name: string; version: number; purpose: string; riskClass: string; provider: string; updatedAt: Date }) {
  return {
    id: r.id,
    name: r.name,
    version: r.version,
    purpose: r.purpose,
    risk_class: r.riskClass,
    provider: r.provider,
    updated_at: r.updatedAt.toISOString(),
  };
}

function ropaJson(r: { id: string; systemId: string; purpose: string; categories: string[]; legalBasis: string; retention: string; processors: string[]; updatedAt: Date }) {
  return {
    id: r.id,
    system_id: r.systemId,
    purpose: r.purpose,
    categories: r.categories,
    legal_basis: r.legalBasis,
    retention: r.retention,
    processors: r.processors,
    updated_at: r.updatedAt.toISOString(),
  };
}

function processorJson(r: { id: string; name: string; dpaSignedAt: string | null; country: string; scope: string; transferBasis: string | null }) {
  return {
    id: r.id,
    name: r.name,
    dpa_signed_at: r.dpaSignedAt,
    country: r.country,
    scope: r.scope,
    transfer_basis: r.transferBasis,
  };
}

// Testowa wersja: wspolny stan repos w pamieci (bez Postgresa), do unit testow tras.
class InMemorySystemRepo implements AiSystemRepo {
  private readonly rowsMap = new Map<string, AiSystemRow2>();
  private seq = 0;

  async create(input: AiSystemInput): Promise<AiSystemRow2> {
    const id = `10000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
    const row: AiSystemRow2 = {
      id,
      name: input.name,
      version: input.version ?? 1,
      purpose: input.purpose,
      riskClass: input.riskClass,
      provider: input.provider,
      updatedAt: new Date(0),
    };
    this.rowsMap.set(id, row);
    return { ...row };
  }

  async update(id: string, patch: { purpose?: string; version?: number }): Promise<AiSystemRow2 | null> {
    const row = this.rowsMap.get(id);
    if (!row) return null;
    if (patch.purpose !== undefined) row.purpose = patch.purpose;
    if (patch.version !== undefined) row.version = patch.version;
    return { ...row };
  }

  async list(): Promise<AiSystemRow2[]> {
    return [...this.rowsMap.values()].map((r) => ({ ...r }));
  }

  async find(id: string): Promise<AiSystemRow2 | null> {
    const row = this.rowsMap.get(id);
    return row ? { ...row } : null;
  }

  rows(): AiSystemRow2[] {
    return [...this.rowsMap.values()].map((r) => ({ ...r }));
  }
}

interface AiSystemRow2 {
  id: string;
  name: string;
  version: number;
  purpose: string;
  riskClass: AiSystemInput['riskClass'];
  provider: AiSystemInput['provider'];
  updatedAt: Date;
}

class InMemoryRopaRepo implements RopaRepo {
  private readonly items: Array<RopaEntryInput & { id: string }> = [];

  async create(input: RopaEntryInput): Promise<ReturnType<typeof ropaToRow>> {
    const id = `20000000-0000-4000-8000-${String(this.items.length + 1).padStart(12, '0')}`;
    this.items.push({ ...input, id });
    return ropaToRow(id, input);
  }

  async list(): Promise<Array<ReturnType<typeof ropaToRow>>> {
    return this.items.map((i) => ropaToRow(i.id, i));
  }

  raw(): RopaEntryInput[] {
    return [...this.items];
  }
}

function ropaToRow(id: string, input: RopaEntryInput) {
  return {
    id,
    systemId: input.systemId,
    purpose: input.purpose,
    categories: [...input.categories],
    legalBasis: input.legalBasis,
    retention: input.retention,
    processors: [...input.processors],
    updatedAt: new Date(0),
  };
}

class InMemoryProcessorRouteRepo implements ProcessorRepo {
  private readonly items: ProcessorRow2[] = [];
  private seq = 0;

  async create(input: ProcessorInput): Promise<ProcessorRow2> {
    if (input.name.trim() === '') throw new Error('Nazwa dostawcy jest wymagana.');
    if (input.country.trim() === '') throw new Error('Kraj dostawcy jest wymagany.');
    const id = `30000000-0000-4000-8000-${String(++this.seq).padStart(12, '0')}`;
    const row: ProcessorRow2 = { id, name: input.name, dpaSignedAt: input.dpaSignedAt, country: input.country, scope: input.scope, transferBasis: null };
    this.items.push(row);
    return { ...row };
  }

  async markDpaSigned(id: string, dpaSignedAt: string): Promise<ProcessorRow2 | null> {
    const row = this.items.find((i) => i.id === id);
    if (!row) return null;
    row.dpaSignedAt = dpaSignedAt;
    return { ...row };
  }

  async list(): Promise<ProcessorRow2[]> {
    return [...this.items];
  }
}

interface ProcessorRow2 {
  id: string;
  name: string;
  dpaSignedAt: string | null;
  country: string;
  scope: 'llm' | 'hosting' | 'other';
  transferBasis: string | null;
}

export class InMemoryComplianceRepos {
  readonly systems = new InMemorySystemRepo();
  readonly ropa = new InMemoryRopaRepo();
  readonly processors = new InMemoryProcessorRouteRepo();
  readonly agentLinks = new Map<string, string>();
}
