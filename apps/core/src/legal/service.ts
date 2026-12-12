import { createHash } from 'node:crypto';
import { createError, type ActionableError, type AuditSink, type Clock } from '@acos/contracts';
import type { InboxSink } from '../policy/engine.js';
import { renderLetterText } from '../letters/generator.js';
import type { LegalStore } from './store.js';
import { findTemplate } from './templates.js';
import {
  INTENT_CONTRACT_DEVIATION,
  INTENT_CONTRACT_SIGN,
  type Actor,
  type Contract,
  type ContractTemplate,
  type Deviation,
  type SignatureRequest,
} from './types.js';

/** Port wykonania podpisu (ADR-0014: tylko człowiek). Adapter fake w testach; prawdziwy podpis to DocumentSigner. */
export interface SignPort {
  sign(contractId: string, signerId: string): Promise<void>;
}
export class FakeSignPort implements SignPort {
  readonly signed: Array<{ contractId: string; signerId: string }> = [];
  async sign(contractId: string, signerId: string): Promise<void> {
    this.signed.push({ contractId, signerId });
  }
}

export interface LegalDeps {
  store: LegalStore;
  inbox: InboxSink;
  audit: AuditSink;
  clock: Clock;
  newId: () => string;
  signer: SignPort;
  /** Domyślnie wzorce wbudowane (templates.ts). */
  templates?: (id: string) => ContractTemplate | undefined;
}

export type Fail = { ok: false; error: ActionableError };

const norm = (s: string): string => s.replace(/\s+/g, ' ').trim();
const heading = (clauseId: string): string => `§ ${clauseId}.`;

export class LegalService {
  constructor(private readonly d: LegalDeps) {}

  private fail(code: 'VALIDATION_FAILED' | 'FORBIDDEN' | 'NOT_FOUND' | 'CONFLICT', message: string, cid: string): Fail {
    return { ok: false, error: createError({ code, message, correlation_id: cid }) };
  }

  private template(id: string): ContractTemplate | undefined {
    return (this.d.templates ?? findTemplate)(id);
  }

  /** Projekt umowy ze wzorca. Idempotentny: ten sam szablon i zmienne dają tę samą umowę. */
  async draftContract(actor: Actor, templateId: string, vars: Record<string, string>, cid: string): Promise<{ ok: true; contract: Contract; created: boolean } | Fail> {
    const t = this.template(templateId);
    if (!t) return this.fail('NOT_FOUND', 'Nieznany wzorzec umowy', cid);
    const sortedVars = Object.keys(vars).sort().map((k) => [k, vars[k]]);
    const dedupKey = createHash('sha256').update(JSON.stringify([templateId, sortedVars])).digest('hex');
    const clauses = t.clauses.map((c) => `${heading(c.id)} ${c.title}\n${c.text}`).join('\n\n');
    const body = renderLetterText(`${t.body}\n\n${clauses}`, vars);
    const c: Contract = {
      id: this.d.newId(),
      templateId,
      dedupKey,
      title: t.title,
      body,
      status: 'draft',
      authorKind: actor.kind,
      authorId: actor.id,
      deviations: [],
      createdAt: this.d.clock.now().toISOString(),
    };
    const { created, contract } = await this.d.store.insertContract(c);
    return { ok: true, contract, created };
  }

  /** Zmiana treści projektu (np. negocjacje). Wymaga ponownej kontroli klauzul. */
  async editBody(contractId: string, body: string, cid: string): Promise<{ ok: true } | Fail> {
    const c = await this.d.store.getContract(contractId);
    if (!c) return this.fail('NOT_FOUND', 'Brak umowy', cid);
    if (c.status === 'sign_requested' || c.status === 'signed') return this.fail('CONFLICT', 'Umowa po wniosku o podpis jest niezmienna', cid);
    await this.d.store.updateContract(contractId, { body, status: 'draft', deviations: [] });
    return { ok: true };
  }

  /** Lista odstępstw od wzorca. Odstępstwa kierują umowę do inboxu jako `attention`. */
  async checkClauses(contractId: string, cid: string): Promise<{ ok: true; deviations: Deviation[] } | Fail> {
    const c = await this.d.store.getContract(contractId);
    if (!c) return this.fail('NOT_FOUND', 'Brak umowy', cid);
    const t = this.template(c.templateId);
    if (!t) return this.fail('NOT_FOUND', 'Wzorzec umowy został usunięty', cid);
    const body = norm(c.body);
    const deviations: Deviation[] = [];
    for (const cl of t.clauses) {
      if (body.includes(norm(cl.text))) continue;
      deviations.push({ clauseId: cl.id, kind: body.includes(heading(cl.id)) ? 'altered' : 'missing' });
    }
    await this.d.store.updateContract(contractId, { status: deviations.length > 0 ? 'deviations' : 'ready', deviations });
    if (deviations.length > 0) {
      await this.d.inbox.enqueue({
        intentId: `contract-deviation:${contractId}:${deviations.map((x) => `${x.clauseId}-${x.kind}`).join(',')}`,
        agentId: 'clause-checker',
        type: INTENT_CONTRACT_DEVIATION,
        requiresContentPreview: true,
        payload: { zone: 'attention', contractId, deviations },
        taint: 'internal',
      });
    }
    return { ok: true, deviations };
  }

  /**
   * Wniosek o podpis => approval `intent.contract.sign`. Agent dostaje FORBIDDEN (audyt `contract.sign_denied`, ADR-0014).
   * Umowa z odstępstwami albo niesprawdzona nie przechodzi dalej.
   */
  async requestSignature(actor: Actor, contractId: string, cid: string): Promise<{ ok: true; request: SignatureRequest } | Fail> {
    if (actor.kind !== 'human') {
      await this.d.audit.append({ actor: { kind: 'agent', id: actor.id }, action: 'contract.sign_denied', meta: { target_id: contractId, result: 'denied', reason_code: 'FORBIDDEN', correlation_id: cid } });
      return this.fail('FORBIDDEN', 'Podpis i wniosek o podpis należą wyłącznie do człowieka', cid);
    }
    const c = await this.d.store.getContract(contractId);
    if (!c) return this.fail('NOT_FOUND', 'Brak umowy', cid);
    if (c.status !== 'ready') return this.fail('CONFLICT', 'Umowa musi przejść kontrolę klauzul bez odstępstw', cid);
    const req: SignatureRequest = { id: this.d.newId(), contractId, requestedBy: actor.id, status: 'requested', decidedBy: null, createdAt: this.d.clock.now().toISOString(), decidedAt: null };
    if (!(await this.d.store.insertSignature(req))) return this.fail('CONFLICT', 'Wniosek o podpis tej umowy już istnieje', cid);
    await this.d.store.updateContract(contractId, { status: 'sign_requested' });
    await this.d.inbox.enqueue({
      intentId: req.id,
      agentId: actor.id,
      type: INTENT_CONTRACT_SIGN,
      requiresContentPreview: true,
      payload: { zone: 'critical', contractId },
      taint: 'internal',
    });
    return { ok: true, request: req };
  }

  /** Podpis po decyzji: tylko człowiek inny niż wnioskodawca (cztery oczy). */
  async signContract(actor: Actor, requestId: string, cid: string): Promise<{ ok: true } | Fail> {
    if (actor.kind !== 'human') {
      await this.d.audit.append({ actor: { kind: 'agent', id: actor.id }, action: 'contract.sign_denied', meta: { target_id: requestId, result: 'denied', reason_code: 'FORBIDDEN', correlation_id: cid } });
      return this.fail('FORBIDDEN', 'Agent nigdy nie podpisuje', cid);
    }
    const req = await this.d.store.getSignature(requestId);
    if (!req) return this.fail('NOT_FOUND', 'Brak wniosku o podpis', cid);
    if (req.status !== 'requested') return this.fail('CONFLICT', 'Wniosek ma już decyzję', cid);
    if (req.requestedBy === actor.id) return this.fail('FORBIDDEN', 'Wnioskodawca nie może podpisać własnego wniosku', cid);
    await this.d.signer.sign(req.contractId, actor.id);
    await this.d.store.decideSignature(requestId, 'signed', actor.id, this.d.clock.now().toISOString());
    await this.d.store.updateContract(req.contractId, { status: 'signed' });
    await this.d.audit.append({ actor: { kind: 'human', id: actor.id }, action: 'contract.signed', meta: { target_id: req.contractId, correlation_id: cid } });
    return { ok: true };
  }
}
