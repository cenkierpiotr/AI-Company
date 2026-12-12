import type { SecretStore } from '@acos/crypto';
import { ENGINE_SECRET_NAME } from './signature.js';
import { outboundFetchFromEnv } from '../safety/outbound-guard.js';

// Klient HTTP API Omniusa (apps/browser-engine). To JEDYNA droga generowania zdjec agentow:
// zero wlasnych skryptow przegladarkowych (ADR-0013 p.2).
// Adres przykladowy; realny host podaje env OMNIUS_BASE_URL (albo opcja baseUrl).
export const OMNIUS_DEFAULT_BASE_URL = process.env['OMNIUS_BASE_URL'] ?? 'http://omnius.internal:3535';
export const OMNIUS_PHOTO_ENDPOINT = '/api/jobs/batch-query';
export const ENGINE_SECRET_HEADER = 'X-Engine-Secret';

export type FetchLike = (
  url: string,
  init: { method: string; headers: Record<string, string>; body: string },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

export interface OmniusClientOptions {
  secrets: SecretStore;
  baseUrl?: string;
  /** Adres webhooka, na ktory Omnius odesle wynik z podpisem X-Nexus-Signature. */
  webhookUrl: string;
  fetch?: FetchLike;
  /** Env dla strazznika SSRF (domyslnie process.env); w produkcji host Omniusa musi byc w ACOS_OUTBOUND_ALLOWED_HOSTS. */
  env?: Record<string, string | undefined>;
}

export class OmniusUnavailableError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
    this.name = 'OmniusUnavailableError';
  }
}

export class OmniusClient {
  private readonly baseUrl: string;
  private readonly doFetch: FetchLike;
  constructor(private readonly opts: OmniusClientOptions) {
    this.baseUrl = (opts.baseUrl ?? OMNIUS_DEFAULT_BASE_URL).replace(/\/+$/, '');
    this.doFetch = opts.fetch ?? ((url, init) => outboundFetchFromEnv(opts.env ?? process.env)(url, init));
  }

  // Zleca wygenerowanie zdjecia; wynik wraca asynchronicznie webhookiem. Zwraca id zadania.
  async requestPhoto(input: { prompt: string; correlationId: string }): Promise<{ jobId: string }> {
    const secret = (await this.opts.secrets.get(ENGINE_SECRET_NAME)).toString('utf8');
    const res = await this.doFetch(`${this.baseUrl}${OMNIUS_PHOTO_ENDPOINT}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', [ENGINE_SECRET_HEADER]: secret },
      body: JSON.stringify({
        provider: 'gemini',
        kind: 'image',
        prompt: input.prompt,
        correlationId: input.correlationId,
        webhookUrl: this.opts.webhookUrl,
      }),
    });
    if (!res.ok) throw new OmniusUnavailableError(`Omnius odpowiedzial statusem ${res.status}.`, res.status);
    const body = (await res.json()) as { jobId?: unknown };
    if (typeof body.jobId !== 'string' || body.jobId === '') throw new OmniusUnavailableError('Odpowiedz Omniusa bez jobId.');
    return { jobId: body.jobId };
  }
}
