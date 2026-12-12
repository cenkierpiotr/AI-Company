import type { AuditEntry, AuditSink } from '@acos/contracts';

export class RecordingAudit implements AuditSink {
  readonly entries: AuditEntry[] = [];
  async append(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { RegexPiiDetector } from '@acos/guardrails';
import { FakeClock } from '@acos/testing';
import { XmlFileSource } from '@acos/ksef-read';
import { FakeInboxSink } from '../../src/policy/engine.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';
import { InMemoryInvoiceRepo } from '../../src/p2p/ingest/repo.js';
import { InvoiceIngestService } from '../../src/p2p/ingest/service.js';
import type { CanonicalInvoice } from '../../src/p2p/ingest/canonical.js';
import type { ProcessorEntry } from '../../src/llm/processor-gate.js';
import type { LlmProviderName } from '../../src/llm/types.js';
import type { QuarantinedLlm } from '../../src/quarantine/extract.js';
import { RecordingPublisher } from '../mcp/helpers.js';
import { FakeQuarantinedLlm } from '../quarantine/fakes.js';

export const CORR = '33333333-3333-4333-8333-333333333333';
const FIXTURES = resolve(__dirname, '../../../../packages/connectors/ksef-read/test/fixtures/fa3');

export function fixtureSource(names?: string[]): XmlFileSource {
  const files = (names ?? readdirSync(FIXTURES).filter((f) => f.endsWith('.xml'))).sort();
  return new XmlFileSource(files.map((f) => ({ id: `KSEF-${f.replace('.xml', '')}`, xml: readFileSync(resolve(FIXTURES, f), 'utf8') })));
}

export const ALL_DATES = { from: '2000-01-01', to: '2100-01-01' };

export function harness(opts: { provider?: LlmProviderName; processors?: ProcessorEntry[]; llm?: QuarantinedLlm } = {}) {
  const repo = new InMemoryInvoiceRepo();
  const publisher = new RecordingPublisher();
  const audit = new FakeAuditSink();
  const inbox = new FakeInboxSink();
  const llm = opts.llm ?? new FakeQuarantinedLlm(false);
  const svc = new InvoiceIngestService({
    repo,
    publisher,
    audit,
    inbox,
    clock: new FakeClock(new Date('2026-12-01T10:00:00Z')),
    newId: randomUUID,
    instance: 'test',
    processors: () => opts.processors ?? [],
    provider: opts.provider ?? 'codix',
    llm,
    pii: new RegexPiiDetector(),
  });
  return { repo, publisher, audit, inbox, svc, llm };
}

export function canon(over: Partial<CanonicalInvoice> = {}): CanonicalInvoice {
  return {
    source: 'ksef',
    ksefNumber: 'KSEF-X1',
    kind: 'vat',
    number: 'FV/1',
    issueDate: '2026-11-30',
    nip: '5252248481',
    vendorName: 'Dostawca',
    currency: 'PLN',
    netMinor: 10000,
    vatMinor: 2300,
    grossMinor: 12300,
    dueDate: '2026-12-31',
    lines: [],
    correction: null,
    ...over,
  };
}

export const DOC = { source: 'ksef' as const, blobRef: 'b', sha256: 'a'.repeat(64), mime: 'application/xml' as const };
