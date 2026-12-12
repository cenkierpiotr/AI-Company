import { randomUUID } from 'node:crypto';
import type { AuditSink, Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { ApprovalFlow } from '../w53-common/approval-flow.js';
import { DomainError, textIn, type Actor } from '../w53-common/errors.js';
import type { RndStore } from './store.js';
import { RND_AGENT_ID, RND_PATENT_FILING_INTENT, type PatentFiling, type RdProject } from './types.js';

export interface RndServiceDeps {
  clock: Clock;
  store: RndStore;
  inbox: InboxSink;
  audit: AuditSink;
  newId?: () => string;
}

/**
 * B+R: rejestr projektow i szkice zgloszen patentowych. Zlozenie w urzedzie wylacznie decyzja czlowieka innego niz autor;
 * sam modul niczego nie wysyla na zewnatrz.
 */
export class RndService {
  private readonly flow: ApprovalFlow<PatentFiling>;
  private readonly id: () => string;
  constructor(private readonly d: RndServiceDeps) {
    this.id = d.newId ?? randomUUID;
    this.flow = new ApprovalFlow<PatentFiling>({
      clock: d.clock,
      store: d.store.filings,
      inbox: d.inbox,
      audit: d.audit,
      intentType: RND_PATENT_FILING_INTENT,
      auditPrefix: 'rnd.patent_filing',
      moduleAgentId: RND_AGENT_ID,
      noun: 'Zgloszenie patentowe',
      preview: (f) => ({ projectId: f.projectId, title: f.title, abstract: f.abstract }),
      newId: this.id,
    });
  }

  /** Rejestracja projektu; ten sam kod drugi raz zwraca istniejacy projekt. */
  async registerProject(input: { code: string; title: string; summary?: string }, actor: Actor): Promise<{ project: RdProject; created: boolean }> {
    const project: RdProject = {
      id: this.id(),
      code: textIn(input.code, 1, 40, 'Kod'),
      title: textIn(input.title, 1, 200, 'Tytul'),
      summary: (input.summary ?? '').trim().slice(0, 2000),
      createdBy: actor.id,
      createdAt: this.flow.nowIso(),
    };
    const res = await this.d.store.insertProject(project);
    if (res.created) await this.flow.audit(actor, 'project.registered', { project_id: res.project.id, code: project.code });
    return res;
  }

  listProjects(): Promise<RdProject[]> {
    return this.d.store.listProjects();
  }

  async draftFiling(input: { projectId: string; title: string; abstract: string }, actor: Actor): Promise<{ filing: PatentFiling; created: boolean }> {
    if (!(await this.d.store.getProject(input.projectId))) throw new DomainError('NOT_FOUND', 'Projekt B+R: nie znaleziono.');
    const res = await this.flow.create(
      { id: this.id(), projectId: input.projectId, title: textIn(input.title, 1, 200, 'Tytul'), abstract: textIn(input.abstract, 1, 8000, 'Opis'), status: 'draft', draftedBy: actor.id, decidedBy: null, createdAt: this.flow.nowIso(), decidedAt: null, doneAt: null },
      actor,
    );
    return { filing: res.item, created: res.created };
  }
  submitForApproval(id: string, actor: Actor): Promise<{ intentId: string }> {
    return this.flow.submit(id, actor);
  }
  decide(id: string, approve: boolean, actor: Actor): Promise<PatentFiling> {
    return this.flow.decide(id, approve, actor);
  }
  markFiled(id: string, actor: Actor): Promise<PatentFiling> {
    return this.flow.markDone(id, actor);
  }
  list(status?: PatentFiling['status']): Promise<PatentFiling[]> {
    return this.flow.list(status);
  }
}
