import type { Connector } from '@acos/connector-sdk';
import type { EnvelopeRequest, EnvelopeResult, EnvelopeStatus, EsignPort, SignedArtifact } from './types.js';

/** Atrapa: zapisuje koperty w pamieci, nic nie wysyla. Dwa razy ten sam klucz = jedna koperta. */
export class FakeEsignConnector implements Connector, EsignPort {
  readonly name = 'esign-fake';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly envelopes = new Map<string, EnvelopeRequest>();
  private readonly byKey = new Map<string, string>();

  async createEnvelope(req: EnvelopeRequest): Promise<EnvelopeResult> {
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior) return { id: prior, status: 'draft', reused: true };
    const id = `fake-${this.envelopes.size + 1}`;
    this.envelopes.set(id, req);
    this.byKey.set(req.idempotencyKey, id);
    return { id, status: 'draft', reused: false };
  }
  async status(id: string): Promise<EnvelopeStatus> {
    return this.envelopes.has(id) ? 'draft' : 'failed';
  }
  async download(): Promise<SignedArtifact[]> {
    return [];
  }
}
