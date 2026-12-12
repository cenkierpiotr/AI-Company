import type { AuditSink } from '@acos/contracts';
import { evaluateBec, type BecVerdict, type InboundMail } from './bec-guard.js';
import type { VendorRegistry } from './vendor-registry.js';
import type { QuarantineOutcome, QuarantinePipeline } from '../quarantine/pipeline.js';

export interface BecScreenDeps {
  registry: VendorRegistry;
  pipeline: QuarantinePipeline;
  audit: AuditSink;
  ownDomains: readonly string[];
  executives: readonly string[];
  /** UUID aktora systemowego dla wpisu audytu. */
  actorId: string;
}

export type BecScreenResult =
  | { status: 'quarantined'; verdict: BecVerdict }
  | { status: 'proposed' | 'blocked'; verdict: BecVerdict; outcome: QuarantineOutcome };

/**
 * M2-T12 + M1-T02: ocena BEC przed jakimkolwiek modelem. Wynik wysokiego ryzyka (escalate) wstrzymuje
 * wiadomosc w kwarantannie (bez wywolania modeli) i zapisuje audyt. Reszta idzie normalna sciezka kwarantanny.
 * Audyt bez PII: tylko kody ustalen i identyfikatory; adres, tresc i IBAN nie opuszczaja wiadomosci.
 */
export async function screenInboundMail(mail: InboundMail, correlationId: string, deps: BecScreenDeps): Promise<BecScreenResult> {
  const vendors = await deps.registry.list();
  const verdict = evaluateBec(mail, { vendors, ownDomains: deps.ownDomains, executives: deps.executives });
  if (verdict.escalate) {
    await deps.audit.append({
      actor: { kind: 'system', id: deps.actorId },
      action: 'mail.bec_quarantined',
      meta: {
        rule: 'bec_guard',
        zone: verdict.zone ?? 'attention',
        correlation_id: correlationId,
        count: verdict.findings.length,
        reason_code: [...new Set(verdict.findings.map((f) => f.code))].join(','),
        ...(verdict.vendorId ? { subject_id: verdict.vendorId } : {}),
      },
    });
    return { status: 'quarantined', verdict };
  }
  const outcome = await deps.pipeline.process({
    kind: 'email',
    content: `${mail.subject}\n${mail.body}`,
    source: 'inbound_mail',
    correlationId,
  });
  return { status: outcome.status, verdict, outcome };
}
