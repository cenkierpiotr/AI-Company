import { ConnectorApiError, OAuth2Client, assertMode, mapHttpError, withRetry, type Connector, type HttpResponse, type HttpTransport, type ModeGates } from '@acos/connector-sdk';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { EnvelopeRequest, EnvelopeResult, EnvelopeStatus, EsignPort, SignedArtifact } from './types.js';
import { reject, validateRequest } from './validate.js';

/** Dokumentacja: https://developers.autenti.com (Stoplight, renderowana dynamicznie; nie odczytana automatycznie). */
export const AUTENTI_API_VERSION = 'v1-zalozenie';
export const AUTENTI_DOCS_URL = 'https://developers.autenti.com';

/**
 * UWAGA: sciezki to ZALOZENIE (dokumentacja Stoplight niedostepna dla automatycznego odczytu 2026-12-12).
 * Przed uzyciem na zywo nalezy je porownac z dokumentacja i nadpisac przez `endpoints`.
 */
export interface AutentiEndpoints {
  create: string;
  status: (id: string) => string;
  download: (id: string) => string;
}

export const DEFAULT_ENDPOINTS: AutentiEndpoints = {
  create: '/v1/documents',
  status: (id) => `/v1/documents/${encodeURIComponent(id)}`,
  download: (id) => `/v1/documents/${encodeURIComponent(id)}/signed`,
};

const Created = z.object({ id: z.string().min(1), status: z.string().optional() });
const StatusResp = z.object({ status: z.string() });
const Files = z.object({ files: z.array(z.object({ name: z.string(), mime: z.string(), contentBase64: z.string() })) });

const STATUS_MAP: Record<string, EnvelopeStatus> = {
  draft: 'draft',
  sent: 'sent',
  pending: 'sent',
  in_progress: 'sent',
  completed: 'completed',
  signed: 'completed',
  declined: 'declined',
  rejected: 'declined',
  expired: 'expired',
  failed: 'failed',
};

export interface AutentiOptions {
  transport: HttpTransport;
  oauth: OAuth2Client;
  mode: 'draft' | 'execute';
  gates?: ModeGates;
  endpoints?: AutentiEndpoints;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
}

/** Konektor `out`: koperty podpisowe Autenti. Domyslnie draft (bez zadan HTTP). Niezweryfikowany na zywo. */
export class AutentiConnector implements Connector, EsignPort {
  readonly name = 'esign-autenti';
  readonly direction = 'out' as const;
  readonly mode: 'draft' | 'execute';
  private readonly byKey = new Map<string, Promise<EnvelopeResult>>();
  private seq = 0;

  constructor(private readonly o: AutentiOptions) {
    this.mode = o.mode;
    assertMode(this.direction, this.mode, o.gates);
  }

  private cid(): string {
    return this.o.correlationId?.() ?? `esign-autenti-${++this.seq}`;
  }

  private async call(method: 'GET' | 'POST', path: string, what: string, body?: string, idem?: string): Promise<HttpResponse> {
    const cid = this.cid();
    const retryOpts = { maxAttempts: 3, baseMs: 200, idempotent: method === 'GET' || idem !== undefined, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) };
    return withRetry(async () => {
      const token = await this.o.oauth.getAccessToken();
      const res = await this.o.transport.request({
        method,
        path,
        headers: {
          authorization: `Bearer ${token}`,
          accept: 'application/json',
          'x-acos-api-version': AUTENTI_API_VERSION,
          ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
          ...(idem !== undefined ? { 'idempotency-key': idem } : {}),
        },
        ...(body !== undefined ? { body } : {}),
      });
      if (res.status === 401) this.o.oauth.invalidate();
      if (res.status < 200 || res.status >= 300) throw new ConnectorApiError(mapHttpError('Autenti', res.status, res.headers, cid, what));
      return res;
    }, retryOpts);
  }

  private parse<T>(schema: z.ZodType<T>, res: HttpResponse, what: string): T {
    let json: unknown;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    const p = schema.safeParse(json);
    if (!p.success) throw new ConnectorApiError(mapHttpError('Autenti', 502, {}, this.cid(), `${what}: odpowiedz niezgodna ze schematem`));
    return p.data;
  }

  /** Zawsze asynchronicznie odrzucane (nawet bledy walidacji), jak porty w SDK. */
  async createEnvelope(req: EnvelopeRequest): Promise<EnvelopeResult> {
    validateRequest(req, this.mode === 'execute', this.cid());
    const prior = this.byKey.get(req.idempotencyKey);
    if (prior) return prior.then((r) => ({ ...r, reused: true }));
    const job = this.doCreate(req);
    this.byKey.set(req.idempotencyKey, job);
    job.catch(() => this.byKey.delete(req.idempotencyKey));
    return job;
  }

  private async doCreate(req: EnvelopeRequest): Promise<EnvelopeResult> {
    if (this.mode === 'draft') {
      const h = createHash('sha256').update(req.idempotencyKey).digest('hex').slice(0, 16);
      return { id: `draft:${h}`, status: 'draft', reused: false };
    }
    const body = JSON.stringify({
      title: req.title,
      externalId: req.idempotencyKey,
      documents: req.docs.map((d) => ({ name: d.name, contentType: d.mime, content: d.bytes.toString('base64') })),
      signers: req.signers.map((s) => ({ name: s.name, email: s.email })),
    });
    const res = await this.call('POST', (this.o.endpoints ?? DEFAULT_ENDPOINTS).create, 'createEnvelope', body, req.idempotencyKey);
    const d = this.parse(Created, res, 'createEnvelope');
    return { id: d.id, status: STATUS_MAP[(d.status ?? 'sent').toLowerCase()] ?? 'sent', reused: false };
  }

  async status(id: string): Promise<EnvelopeStatus> {
    if (id.startsWith('draft:')) return 'draft';
    const res = await this.call('GET', (this.o.endpoints ?? DEFAULT_ENDPOINTS).status(id), 'status');
    const d = this.parse(StatusResp, res, 'status');
    return STATUS_MAP[d.status.toLowerCase()] ?? 'failed';
  }

  async download(id: string): Promise<SignedArtifact[]> {
    if (id.startsWith('draft:')) reject('VALIDATION_FAILED', 'esign: koperta robocza nie ma podpisanych plikow', this.cid());
    const res = await this.call('GET', (this.o.endpoints ?? DEFAULT_ENDPOINTS).download(id), 'download');
    return this.parse(Files, res, 'download').files.map((f) => ({ name: f.name, mime: f.mime, bytes: Buffer.from(f.contentBase64, 'base64') }));
  }
}
