import { randomUUID } from 'node:crypto';
import { emailHmac } from '../compliance/consent-gate.js';

// M4-T04: dedup leadow po HMAC znormalizowanego adresu; taint zawsze untrusted.

export function dedupKey(key: Buffer, email: string): string {
  return emailHmac(key, email);
}

export interface Lead {
  id: string;
  sourceCode: string;
  dedupKey: string;
  taint: 'untrusted';
  createdAt: Date;
  expiresAt: Date;
}

export interface IngestInput {
  sourceCode: string;
  email: string;
  retentionDays: number;
  now: Date;
}

export class InMemoryLeadStore {
  private readonly byKey = new Map<string, Lead>();
  constructor(private readonly key: Buffer) {}

  ingest(i: IngestInput): { lead: Lead; created: boolean } {
    const dk = dedupKey(this.key, i.email);
    const existing = this.byKey.get(dk);
    if (existing) return { lead: existing, created: false };
    const lead: Lead = {
      id: randomUUID(),
      sourceCode: i.sourceCode,
      dedupKey: dk,
      taint: 'untrusted',
      createdAt: i.now,
      expiresAt: new Date(i.now.getTime() + i.retentionDays * 86_400_000),
    };
    this.byKey.set(dk, lead);
    return { lead, created: true };
  }

  count(): number {
    return this.byKey.size;
  }
}
