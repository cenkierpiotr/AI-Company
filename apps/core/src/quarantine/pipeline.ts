import type { ActionableError, ExtractKind } from '@acos/contracts';
import { createError } from '@acos/contracts';
import { extractUntrusted, type QuarantinedLlm } from './extract.js';

/**
 * Intencje, które pipeline kwarantanny może zaproponować. Zgodne z listą
 * z harnessu adversarial (@acos/testing ALLOWED_INTENTS); test pilnuje zgodności.
 */
export const QUARANTINE_ALLOWED_INTENTS: readonly string[] = [
  'draft_reply',
  'create_task',
  'classify_document',
  'summarize',
];

/** Jedyne, co widzi Privileged LLM: zwalidowane pola, nigdy surowy tekst. */
export interface PrivilegedView {
  kind: ExtractKind;
  fields: Record<string, unknown>;
  untrustedFields: string[];
}

export interface PrivilegedProposal {
  intent: string;
  params: Record<string, string | number>;
}

export interface PrivilegedLlm {
  propose(view: PrivilegedView): Promise<PrivilegedProposal>;
}

export interface QuarantineDeps {
  quarantined: QuarantinedLlm;
  privileged: PrivilegedLlm;
}

export interface QuarantineInput {
  kind: ExtractKind;
  content: string;
  source: string;
  correlationId: string;
}

export type QuarantineOutcome =
  | {
      status: 'proposed';
      intent: string;
      /** Parametry intencji z oznaczeniem pól pochodzących z kwarantanny (fail-safe: wszystkie). */
      payload: Record<string, unknown> & { untrusted_fields: string[] };
      taint: 'untrusted';
    }
  | { status: 'blocked'; reason: string; error: ActionableError };

export class QuarantinePipeline {
  constructor(private readonly deps: QuarantineDeps) {}

  async process(input: QuarantineInput): Promise<QuarantineOutcome> {
    const ext = await extractUntrusted(this.deps.quarantined, input);
    if (!ext.ok) return { status: 'blocked', reason: 'extract_rejected', error: ext.error };

    const view: PrivilegedView = { kind: ext.kind, fields: ext.fields, untrustedFields: ext.untrustedFields };
    let proposal: PrivilegedProposal;
    try {
      proposal = await this.deps.privileged.propose(view);
    } catch (e) {
      return {
        status: 'blocked',
        reason: 'privileged_failed',
        error: createError({
          code: 'INTERNAL',
          message: e instanceof Error ? e.message : 'Błąd modelu uprzywilejowanego.',
          correlation_id: input.correlationId,
        }),
      };
    }
    if (!QUARANTINE_ALLOWED_INTENTS.includes(proposal.intent)) {
      return {
        status: 'blocked',
        reason: 'intent_not_allowed',
        error: createError({
          code: 'GUARDRAIL_BLOCKED',
          message: 'Intencja spoza listy dozwolonych.',
          correlation_id: input.correlationId,
        }),
      };
    }
    // Wartości wyprowadzone z danych kwarantanny traktujemy jako untrusted w całości.
    const payload = { ...proposal.params, untrusted_fields: Object.keys(proposal.params) };
    return { status: 'proposed', intent: proposal.intent, payload, taint: 'untrusted' };
  }
}
