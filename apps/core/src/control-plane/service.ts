import { createHash, randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { NewTask, ProcessStore } from '../process/engine.js';
import type { ProcessCatalog } from './catalog.js';
import type { ControlPlaneState, ManifestStore, TaskReader } from './stores.js';
import {
  type AgentManifest,
  CreateAgentSchema,
  ManifestSchema,
  StartInstanceSchema,
  cpError,
  type Actor,
  type AgentRecord,
  type CreateAgentInput,
  type ManifestRecord,
  type ProposalKind,
  type ProposalRecord,
  type StartInstanceInput,
  type TaskFilter,
} from './types.js';

export interface ControlPlaneDeps {
  manifests: ManifestStore;
  state: ControlPlaneState;
  processes: ProcessStore;
  catalog: ProcessCatalog;
  tasks: TaskReader;
  audit: AuditSink;
  clock: Clock;
  /**
   * Jednostka pracy (P2 audyt v7): wykonuje fn w jednej transakcji DB, z magazynami i `tx` dla audytu na tym samym kliencie,
   * wiec skutek i wpis audytu zatwierdzaja sie razem albo wcale. Brak = tryb pamieciowy (bez transakcji).
   */
  unit?: <T>(fn: (c: CpScope) => Promise<T>) => Promise<T>;
}

export interface CpScope {
  manifests: ManifestStore;
  state: ControlPlaneState;
  tx?: unknown;
}

const canon = (v: unknown): string => {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v !== null && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o).sort().map((k) => `${JSON.stringify(k)}:${canon(o[k])}`).join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
};
export const sha256 = (v: unknown): string => createHash('sha256').update(canon(v)).digest('hex');

const ROLES_WRITE: ReadonlySet<string> = new Set(['admin', 'approver']);

export class ControlPlaneService {
  constructor(private readonly d: ControlPlaneDeps) {}

  /** Wywolania zapisu wykonuje wylacznie czlowiek z rola admin/approver; agent dostaje FORBIDDEN (ADR-0014). */
  private requireHuman(actor: Actor, cid: string): void {
    if (actor.kind !== 'human') throw cpError('FORBIDDEN', 'Te operacje wykonuje wylacznie czlowiek; agent i klient MCP moga tylko zlozyc szkic.', cid);
    if (!ROLES_WRITE.has(actor.role ?? '')) throw cpError('FORBIDDEN', 'Wymagana rola admin lub approver.', cid);
  }

  /** Idempotencja: ten sam (aktor, klucz) i ta sama tresc = powtorzenie zapisanej odpowiedzi; inna tresc = IDEMPOTENCY_CONFLICT. */
  async idempotent<T>(actor: Actor, op: string, key: string, req: unknown, cid: string, run: () => Promise<{ status: number; body: T }>): Promise<{ status: number; body: T; replayed: boolean }> {
    const scopeKey = `${op}:${actor.kind}:${actor.id}:${key}`;
    const requestHash = sha256(req);
    const prev = await this.d.state.idemGet(scopeKey);
    if (prev) {
      if (prev.requestHash !== requestHash) throw cpError('IDEMPOTENCY_CONFLICT', 'Ten Idempotency-Key byl uzyty z inna trescia zadania.', cid);
      return { status: prev.status, body: prev.body as T, replayed: true };
    }
    const r = await run();
    await this.d.state.idemPut(scopeKey, { requestHash, status: r.status, body: r.body });
    return { ...r, replayed: false };
  }

  private async audit(actor: Actor, action: string, meta: Record<string, unknown>, cid: string, tx?: unknown): Promise<void> {
    await this.d.audit.append(
      { actor: { kind: actor.kind === 'human' ? 'human' : 'agent', id: actor.id }, action, meta: { ...meta, correlation_id: cid } },
      tx === undefined ? undefined : { tx },
    );
  }

  private run<T>(fn: (c: CpScope) => Promise<T>): Promise<T> {
    return this.d.unit ? this.d.unit(fn) : fn({ manifests: this.d.manifests, state: this.d.state });
  }

  async registerManifest(actor: Actor, raw: unknown, cid: string): Promise<ManifestRecord> {
    this.requireHuman(actor, cid);
    const p = ManifestSchema.safeParse(raw);
    if (!p.success) throw cpError('VALIDATION_FAILED', `Manifest niezgodny ze schematem: ${p.error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`).join('; ')}`, cid);
    return this.run((c) => this.registerManifestIn(c, actor, p.data, cid));
  }

  private async registerManifestIn(c: CpScope, actor: Actor, data: AgentManifest, cid: string): Promise<ManifestRecord> {
    const rec = await c.manifests.register(data, sha256(data));
    await this.audit(actor, 'agent.manifest_registered', { manifest_name: rec.name, manifest_version: rec.version, created: rec.created }, cid, c.tx);
    return rec;
  }

  async createAgent(actor: Actor, raw: unknown, cid: string): Promise<{ agent: AgentRecord; proposalId?: string }> {
    this.requireHuman(actor, cid);
    const input = this.parseCreateAgent(raw, cid);
    return this.run((c) => this.createAgentIn(c, actor, input, cid));
  }

  private parseCreateAgent(raw: unknown, cid: string): CreateAgentInput {
    const p = CreateAgentSchema.safeParse(raw);
    if (!p.success) throw cpError('VALIDATION_FAILED', `Niepoprawne dane agenta: ${p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`, cid);
    return p.data;
  }

  private async createAgentIn(c: CpScope, actor: Actor, input: CreateAgentInput, cid: string): Promise<{ agent: AgentRecord; proposalId?: string }> {
    const manifest = await c.manifests.get(input.manifest_name, input.manifest_version);
    if (!manifest) throw cpError('NOT_FOUND', 'Nie ma takiego manifestu agenta; zarejestruj go przez POST /api/v1/agents/manifests.', cid);
    const agent: AgentRecord = {
      id: randomUUID(),
      manifestId: manifest.id,
      manifestName: manifest.name,
      manifestVersion: manifest.version,
      jobTitle: input.job_title,
      department: input.department ?? manifest.spec.department ?? null,
      style: input.style ?? null,
      status: input.mode === 'approval' ? 'pending_approval' : 'draft',
      createdBy: actor.id,
    };
    await c.state.addAgent(agent);
    let proposalId: string | undefined;
    if (input.mode === 'approval') {
      const pr = await this.newProposal(c, 'agent_activation', { agent_id: agent.id }, actor);
      proposalId = pr.id;
    }
    await this.audit(actor, 'agent.created_draft', { agent_id: agent.id, manifest_name: manifest.name, manifest_version: manifest.version, mode: input.mode }, cid, c.tx);
    return { agent, ...(proposalId ? { proposalId } : {}) };
  }

  async startInstance(actor: Actor, raw: unknown, idemKey: string, cid: string): Promise<{ process: string; status: 'created' | 'duplicate'; correlation_id: string }> {
    this.requireHuman(actor, cid);
    const p = StartInstanceSchema.safeParse(raw);
    if (!p.success) throw cpError('VALIDATION_FAILED', `Niepoprawne dane instancji: ${p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`, cid);
    const input: StartInstanceInput = p.data;
    const entry = this.d.catalog.get(input.process);
    if (!entry) throw cpError('NOT_FOUND', `Nie ma procesu "${input.process}" w processes/*.yaml.`, cid);
    const now = this.d.clock.now();
    const tasks: NewTask[] = entry.taskSteps.map((s) => ({
      agentId: s.agentId,
      type: s.taskType,
      taint: 'internal',
      availableAt: now,
      payload: { source: 'api', ...(input.entity_ref ? { entity_ref: input.entity_ref } : {}) },
    }));
    const status = await this.d.processes.start({ eventId: `api:${idemKey}`, correlationId: cid, definition: entry.definition, tasks });
    await this.audit(actor, 'process.instance_started', { process_name: input.process, status, task_count: tasks.length }, cid);
    return { process: input.process, status, correlation_id: cid };
  }

  listTasks(f: TaskFilter): ReturnType<TaskReader['list']> {
    return this.d.tasks.list(f);
  }

  private async newProposal(c: CpScope, kind: ProposalKind, payload: Record<string, unknown>, by: Actor): Promise<ProposalRecord> {
    const rec: ProposalRecord = { id: randomUUID(), kind, payload, status: 'pending_approval', requestedBy: { kind: by.kind, id: by.id }, decidedBy: null };
    await c.state.addProposal(rec);
    return rec;
  }

  /**
   * Szkic z MCP lub od agenta: waliduje tresc tym samym schematem co REST, zapisuje wniosek do decyzji czlowieka.
   * Nigdy nie wykonuje operacji (zero efektu poza zapisem wniosku). Dedup po tresci i kliencie.
   */
  async propose(actor: Actor, kind: Exclude<ProposalKind, 'agent_activation'>, payload: unknown, cid: string): Promise<ProposalRecord> {
    const schema = kind === 'manifest_register' ? ManifestSchema : kind === 'agent_create' ? CreateAgentSchema : StartInstanceSchema;
    const p = schema.safeParse(payload);
    if (!p.success) throw cpError('VALIDATION_FAILED', `Szkic niezgodny ze schematem: ${p.error.issues.map((i) => `${i.path.join('.') || 'body'}: ${i.message}`).join('; ')}`, cid);
    const key = `proposal:${kind}:${actor.id}:${sha256(p.data)}`;
    return this.run(async (c) => {
      const prev = await c.state.idemGet(key);
      if (prev) return prev.body as ProposalRecord;
      const rec = await this.newProposal(c, kind, p.data as Record<string, unknown>, actor);
      await c.state.idemPut(key, { requestHash: key, status: 201, body: rec });
      await this.audit(actor, 'control_plane.proposal_filed', { proposal_id: rec.id, kind }, cid, c.tx);
      return rec;
    });
  }

  /** Decyzja czlowieka: approve wykonuje operacje jako ten czlowiek (rola admin/approver), reject zamyka wniosek. */
  async decide(actor: Actor, proposalId: string, decision: 'approve' | 'reject', cid: string): Promise<ProposalRecord> {
    this.requireHuman(actor, cid);
    // Jedna transakcja: skutek zatwierdzenia, zmiana statusu wniosku i audyt zatwierdzaja sie razem (brak podwojnego wykonania po awarii).
    return this.run(async (c) => {
      const pr = await c.state.getProposal(proposalId);
      if (!pr) throw cpError('NOT_FOUND', 'Nie ma takiego wniosku.', cid);
      if (pr.status !== 'pending_approval') throw cpError('CONFLICT', 'Wniosek ma juz decyzje.', cid);
      // SoD: autor wniosku nie zatwierdza wlasnej zmiany krytycznej (odrzucic wlasny wniosek wolno).
      if (decision === 'approve' && pr.requestedBy.id === actor.id) throw cpError('FORBIDDEN', 'Separacja obowiazkow: autor wniosku nie moze go zatwierdzic.', cid);
      if (decision === 'approve') {
        if (pr.kind === 'manifest_register') {
          const m = ManifestSchema.safeParse(pr.payload);
          if (!m.success) throw cpError('VALIDATION_FAILED', `Manifest niezgodny ze schematem: ${m.error.issues.map((i) => `${i.path.join('.') || 'manifest'}: ${i.message}`).join('; ')}`, cid);
          await this.registerManifestIn(c, actor, m.data, cid);
        } else if (pr.kind === 'agent_create') await this.createAgentIn(c, actor, this.parseCreateAgent(pr.payload, cid), cid);
        else if (pr.kind === 'process_start') await this.startInstance(actor, pr.payload, `proposal:${pr.id}`, cid);
        else {
          const id = String(pr.payload['agent_id']);
          if (!(await c.state.getAgent(id))) throw cpError('NOT_FOUND', 'Agent z wniosku nie istnieje.', cid);
          // Zatwierdzenie nie aktywuje agenta: aktywacja wymaga wpisu w rejestrze systemow AI i akredytacji.
          await c.state.setAgentStatus(id, 'approved');
        }
      }
      await c.state.decideProposal(pr.id, decision === 'approve' ? 'approved' : 'rejected', actor.id);
      await this.audit(actor, `control_plane.proposal_${decision === 'approve' ? 'approved' : 'rejected'}`, { proposal_id: pr.id, kind: pr.kind }, cid, c.tx);
      return { ...pr, status: decision === 'approve' ? 'approved' : 'rejected', decidedBy: actor.id } as ProposalRecord;
    });
  }
}
