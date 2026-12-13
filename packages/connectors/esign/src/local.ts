import { assertMode, type Connector, type ModeGates, type SecretStore } from '@acos/connector-sdk';
import { createHash } from 'node:crypto';
import type { EnvelopeRequest, EnvelopeResult, EnvelopeStatus, EsignPort, SignedArtifact } from './types.js';
import { reject, validateRequest } from './validate.js';
import { signXadesBes } from './xades.js';

export const LOCAL_KEY_SECRET = 'esign:xades:key';
export const LOCAL_CERT_SECRET = 'esign:xades:cert';

export interface LocalXadesOptions {
  secrets: SecretStore;
  mode: 'draft' | 'execute';
  gates?: ModeGates;
  now?: () => Date;
  correlationId?: () => string;
}

/**
 * Konektor `out`: lokalny podpis XAdES-BES kluczem z SecretStore (jeden podpisujacy = wlasciciel klucza).
 * Agent nie podpisuje (ADR-0014): wymagane decisionRef i akceptacja czlowieka. Wyniki trzymane w pamieci procesu;
 * trwalosc to zadanie warstwy kompozycji (blob store).
 */
export class LocalXadesConnector implements Connector, EsignPort {
  readonly name = 'esign-xades-local';
  readonly direction = 'out' as const;
  readonly mode: 'draft' | 'execute';
  private readonly results = new Map<string, SignedArtifact[]>();
  private readonly byKey = new Map<string, string>();

  constructor(private readonly o: LocalXadesOptions) {
    this.mode = o.mode;
    assertMode(this.direction, this.mode, o.gates);
  }

  private cid(): string {
    return this.o.correlationId?.() ?? 'esign-xades-local';
  }

  async createEnvelope(req: EnvelopeRequest): Promise<EnvelopeResult> {
    validateRequest(req, this.mode === 'execute', this.cid());
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior) return { id: prior, status: this.mode === 'draft' ? 'draft' : 'completed', reused: true };
    const id = `${this.mode === 'draft' ? 'draft' : 'xades'}:${createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 16)}`;
    if (this.mode === 'execute') {
      const key = (await this.o.secrets.get(LOCAL_KEY_SECRET)).toString('utf8');
      const cert = (await this.o.secrets.get(LOCAL_CERT_SECRET)).toString('utf8');
      // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
      const time = (this.o.now ?? (() => new Date()))().toISOString().replace(/\.\d+Z$/, 'Z');
      const out = req.docs.map((d, n) => ({
        name: `${d.name}.xades.xml`,
        mime: 'application/xml',
        bytes: Buffer.from(signXadesBes({ docName: d.name, docBytes: d.bytes, keyPem: key, certPem: cert, signingTime: time, id: `${id.slice(6)}-${n}` }), 'utf8'),
      }));
      this.results.set(id, out);
    }
    this.byKey.set(req.idempotencyKey, id);
    return { id, status: this.mode === 'draft' ? 'draft' : 'completed', reused: false };
  }

  async status(id: string): Promise<EnvelopeStatus> {
    if (id.startsWith('draft:')) return 'draft';
    return this.results.has(id) ? 'completed' : 'failed';
  }

  async download(id: string): Promise<SignedArtifact[]> {
    const r = this.results.get(id);
    if (!r) reject('VALIDATION_FAILED', 'esign: brak podpisanych plikow dla tej koperty', this.cid());
    return r;
  }
}
