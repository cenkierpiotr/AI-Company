import { createError, evtSubject, intentSubject, parseEnvelope, type ActionableError, type AuditSink, type Envelope } from '@acos/contracts';
import { maskPii, type PiiDetector } from '@acos/guardrails';
import { parseFa3, type InvoiceQuery, type InvoiceSource } from '@acos/ksef-read';
import { isProviderAllowed, type ProcessorEntry } from '../../llm/processor-gate.js';
import type { LlmProviderName } from '../../llm/types.js';
import type { InboxSink } from '../../policy/engine.js';
import { extractUntrusted, type QuarantinedLlm } from '../../quarantine/extract.js';
import type { EnvelopePublisher } from '../../mcp/tools.js';
import type { Clock } from '../../safety/counter-store.js';
import {
  dedupKey,
  fromParsed,
  isAuxSource,
  sha256Hex,
  taintOf,
  taintSourceOf,
  type CanonicalInvoice,
  type IngestSource,
} from './canonical.js';
import type { DocumentRef, InvoiceRepo } from './repo.js';
import { validateInvoice } from './validation.js';

/** Agent (system) odpowiedzialny za ingest faktur; w audycie i kopertach intencji. */
export const INGEST_AGENT_ID = '00000000-0000-4000-8000-000000000b02';
export const VERIFY_COUNTERPARTY_INTENT = intentSubject('p2p', 'verify_counterparty');

export interface IngestDeps {
  repo: InvoiceRepo;
  publisher: EnvelopePublisher;
  audit: AuditSink;
  inbox: InboxSink;
  clock: Clock;
  newId: () => string;
  instance: string;
  /** Bramka G2: aktualna lista dostawcow z umowami powierzenia. */
  processors: () => readonly ProcessorEntry[] | Promise<readonly ProcessorEntry[]>;
  provider: LlmProviderName;
  llm: QuarantinedLlm;
  pii: PiiDetector;
}

export type IngestOutcome =
  | { status: 'ingested' | 'pending_aux' | 'needs_attention'; id: string; intentPublished: boolean }
  | { status: 'promoted'; id: string; intentPublished: boolean }
  | { status: 'duplicate' | 'attached'; id: string }
  | { status: 'rejected'; error: ActionableError };

export interface BatchResult {
  outcomes: IngestOutcome[];
  ingested: number;
  duplicates: number;
  rejected: number;
}

const urn = (id: string): string => (id.startsWith('urn:uuid:') ? id : `urn:uuid:${id}`);

export class InvoiceIngestService {
  constructor(private readonly d: IngestDeps) {}

  private async attention(reason: string, code: string, source: IngestSource, correlationId: string, fields?: unknown): Promise<void> {
    await this.d.inbox.enqueue({
      intentId: this.d.newId(),
      agentId: INGEST_AGENT_ID,
      type: 'invoice_attention',
      requiresContentPreview: false,
      // Bez PII: kod bledu, zrodlo i opis przyczyny; tresc faktury nie trafia do inboxu.
      payload: { reason, code, source, correlation_id: correlationId, ...(fields ? { fields } : {}) },
      taint: taintOf(source),
    });
  }

  private async publish(subject: string, kind: 'system' | 'agent', source: IngestSource, dk: string, correlationId: string, payload: Record<string, unknown>): Promise<boolean> {
    const id = urn(this.d.newId());
    const sources = [taintSourceOf(source)];
    if (kind === 'agent') sources.push(`agent:${INGEST_AGENT_ID}`);
    const env: Envelope = parseEnvelope({
      id,
      instance: this.d.instance,
      spec_version: '1',
      schema_version: '1.0.0',
      type: subject,
      source: 'core.p2p.ingest',
      actor: { kind, id: INGEST_AGENT_ID },
      intent_id: id,
      causation_depth: 0,
      correlation_id: urn(correlationId),
      causation_id: urn(correlationId),
      idempotency_key: `${subject}:${dk}`,
      ts: this.d.clock.now().toISOString(),
      taint: { sources },
      payload,
    });
    const res = await this.d.publisher.publish(subject, env);
    return res.ok;
  }

  /** Wspolna sciezka zapisu dla KSeF, pliku, IMAP i PDF (deduplikacja, laczenie, audyt, zdarzenia). */
  async ingest(inv: CanonicalInvoice, doc: DocumentRef, correlationId: string): Promise<IngestOutcome> {
    const v = validateInvoice(inv, correlationId);
    if (!v.ok) {
      await this.d.audit.append({
        actor: { kind: 'system', id: INGEST_AGENT_ID },
        action: 'invoice.rejected',
        meta: { code: v.error.code, source: inv.source, correlation_id: correlationId },
        payload: { number: inv.number, gross_minor: inv.grossMinor },
      });
      if (v.attention) await this.attention(v.error.message, v.error.code, inv.source, correlationId);
      return { status: 'rejected', error: v.error };
    }

    const dk = dedupKey(inv);
    const aux = isAuxSource(inv.source);
    const taint = taintOf(inv.source);

    const existing = (inv.ksefNumber ? await this.d.repo.findByKsefNumber(inv.ksefNumber) : null) ?? (await this.d.repo.findByDedupKey(dk));
    if (existing) {
      await this.d.repo.addDocument(existing.id, doc);
      return { status: 'duplicate', id: existing.id };
    }

    if (aux) {
      // Odczyt pomocniczy dla faktury juz znanej z KSeF: tylko dokument, bez nowego rekordu.
      const known = (await this.d.repo.findByNumberGross(inv.number, inv.grossMinor)).find((r) => r.status !== 'pending_aux');
      if (known) {
        await this.d.repo.addDocument(known.id, doc);
        return { status: 'attached', id: known.id };
      }
      const rec = await this.d.repo.insert({ dedupKey: dk, taint, status: 'pending_aux', correctsId: null, invoice: inv, documents: [doc] });
      await this.afterWrite('invoice.ingested_aux', rec.id, inv, dk, correlationId, false);
      return { status: 'pending_aux', id: rec.id, intentPublished: false };
    }

    let correctsId: string | null = null;
    let status: 'ingested' | 'needs_attention' = 'ingested';
    if (inv.kind === 'correction' && inv.correction) {
      const target = await this.d.repo.findCorrected({ number: inv.correction.number, ksefNumber: inv.correction.ksefNumber });
      correctsId = target?.id ?? null;
      if (!target) status = 'needs_attention';
    }

    const pendingAux = (await this.d.repo.findByNumberGross(inv.number, inv.grossMinor)).find((r) => r.status === 'pending_aux');
    if (pendingAux) {
      const rec = await this.d.repo.promote(pendingAux.id, { dedupKey: dk, taint, status, correctsId, invoice: inv });
      await this.d.repo.addDocument(rec.id, doc);
      if (status === 'needs_attention') await this.attention('Korekta wskazuje nieznaną fakturę korygowaną.', 'INVOICE_INVALID', inv.source, correlationId);
      const intent = await this.afterWrite('invoice.promoted', rec.id, inv, dk, correlationId, status === 'ingested');
      return { status: 'promoted', id: rec.id, intentPublished: intent };
    }

    const rec = await this.d.repo.insert({ dedupKey: dk, taint, status, correctsId, invoice: inv, documents: [doc] });
    if (status === 'needs_attention') await this.attention('Korekta wskazuje nieznaną fakturę korygowaną.', 'INVOICE_INVALID', inv.source, correlationId);
    const intent = await this.afterWrite('invoice.ingested', rec.id, inv, dk, correlationId, status === 'ingested');
    return { status, id: rec.id, intentPublished: intent };
  }

  private async afterWrite(action: string, id: string, inv: CanonicalInvoice, dk: string, correlationId: string, withIntent: boolean): Promise<boolean> {
    await this.d.audit.append({
      actor: { kind: 'system', id: INGEST_AGENT_ID },
      action,
      // meta bez PII: identyfikatory i zrodlo; numer faktury i kwoty tylko w payload (HMAC).
      meta: { invoice_id: id, source: inv.source, kind: inv.kind, correlation_id: correlationId },
      payload: { number: inv.number, gross_minor: inv.grossMinor, nip: inv.nip, vendor: inv.vendorName },
    });
    await this.publish(evtSubject('invoice', 'ingested'), 'system', inv.source, dk, correlationId, {
      invoice_id: id,
      source: inv.source,
      kind: inv.kind,
      status: isAuxSource(inv.source) ? 'pending_aux' : 'ingested',
    });
    if (!withIntent) return false;
    // Intencja budowana wylacznie z pol zweryfikowanych (KSeF), nigdy z tekstu wyekstrahowanego przez LLM.
    return this.publish(VERIFY_COUNTERPARTY_INTENT, 'agent', inv.source, dk, correlationId, { invoice_id: id, nip: inv.nip });
  }

  /** Ingest z KSeF lub pliku FA(3): zrodlo prawdy. */
  async ingestFromSource(source: InvoiceSource, query: InvoiceQuery, origin: 'ksef' | 'file', correlationId: string): Promise<BatchResult> {
    const outcomes: IngestOutcome[] = [];
    for (const meta of await source.list(query)) {
      const xml = await source.fetchXml(meta.ksefNumber);
      let inv: CanonicalInvoice;
      try {
        inv = fromParsed(parseFa3(xml, meta.ksefNumber), origin);
      } catch (e) {
        const error = createError({
          code: 'INVOICE_INVALID',
          message: `Nie udało się odczytać faktury ${meta.ksefNumber}: ${e instanceof Error ? e.message : 'błąd parsowania'}`,
          correlation_id: correlationId,
        });
        await this.attention(error.message, error.code, origin, correlationId);
        outcomes.push({ status: 'rejected', error });
        continue;
      }
      outcomes.push(await this.ingest(inv, { source: origin, blobRef: `ksef:${meta.ksefNumber}`, sha256: sha256Hex(xml), mime: 'application/xml' }, correlationId));
    }
    return summarize(outcomes);
  }

  /** Odczyt pomocniczy z maila lub PDF: PII -> bramka G2 -> maskowanie -> kwarantanna LLM -> rekord pending_aux. */
  async ingestText(kind: 'imap' | 'pdf', text: string, blobRef: string, correlationId: string): Promise<IngestOutcome> {
    const matches = this.d.pii.detect(text);
    const piiDetected = matches.length > 0;
    const processors = await this.d.processors();
    if (!isProviderAllowed({ provider: this.d.provider, piiDetected, processors })) {
      // Fail closed: zero wywolan LLM, czlowiek dostaje pozycje "Wymaga uwagi".
      const error = createError({
        code: 'COMPLIANCE_PROCESSOR_MISSING',
        message: `Dokument zawiera dane osobowe, a dostawca ${this.d.provider} nie ma podpisanej umowy powierzenia.`,
        correlation_id: correlationId,
      });
      await this.d.audit.append({
        actor: { kind: 'system', id: INGEST_AGENT_ID },
        action: 'invoice.blocked_g2',
        meta: { code: error.code, source: kind, provider: this.d.provider, correlation_id: correlationId },
      });
      await this.attention(error.message, error.code, kind, correlationId);
      return { status: 'rejected', error };
    }
    const content = piiDetected ? maskPii(text, matches) : text;
    const res = await extractUntrusted(this.d.llm, { kind: 'invoice', content, source: taintSourceOf(kind), correlationId });
    if (!res.ok) {
      await this.attention(res.error.message, res.error.code, kind, correlationId);
      return { status: 'rejected', error: res.error };
    }
    const f = res.fields;
    const inv: CanonicalInvoice = {
      source: kind,
      ksefNumber: null,
      kind: 'vat',
      number: String(f['invoice_number'] ?? ''),
      issueDate: null,
      nip: null,
      vendorName: typeof f['vendor_name'] === 'string' ? f['vendor_name'] : null,
      currency: String(f['currency'] ?? ''),
      netMinor: null,
      vatMinor: null,
      grossMinor: Number(f['total_minor']),
      dueDate: typeof f['due_date'] === 'string' ? f['due_date'] : null,
      lines: [],
      correction: null,
    };
    return this.ingest(inv, { source: kind, blobRef, sha256: sha256Hex(text), mime: kind === 'pdf' ? 'application/pdf' : 'message/rfc822' }, correlationId);
  }
}

function summarize(outcomes: IngestOutcome[]): BatchResult {
  return {
    outcomes,
    ingested: outcomes.filter((o) => o.status === 'ingested' || o.status === 'promoted' || o.status === 'needs_attention').length,
    duplicates: outcomes.filter((o) => o.status === 'duplicate' || o.status === 'attached').length,
    rejected: outcomes.filter((o) => o.status === 'rejected').length,
  };
}
