import type { AuditEntry, AuditSink } from '@acos/contracts';

// Implementacja fake do testów. Prawdziwy audyt (audit/append.ts) podpina M0-T15.
export class FakeAuditSink implements AuditSink {
  readonly entries: AuditEntry[] = [];
  async append(entry: AuditEntry): Promise<void> {
    this.entries.push(entry);
  }
}
