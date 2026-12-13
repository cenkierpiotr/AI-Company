import { z } from 'zod';
import { ConnectorApiError, FetchHttpTransport, mapHttpError, type Connector, type HttpTransport } from '@acos/connector-sdk';

export interface ViesResult {
  valid: boolean;
  name: string | null;
}

export interface ViesLookup {
  check(countryCode: string, vatNumber: string): Promise<ViesResult>;
}

const Resp = z.object({
  isValid: z.boolean(),
  name: z.string().optional(),
  userError: z.string().optional(),
});

export interface ViesOptions {
  transport: HttpTransport;
  correlationId?: () => string;
}

/** Konektor `in`, tryb `read`: REST VIES (ec.europa.eu), tylko dla kontrahentow UE. */
export class ViesConnector implements Connector, ViesLookup {
  readonly name = 'vies';
  readonly direction = 'in' as const;
  readonly mode = 'read' as const;
  private seq = 0;
  constructor(private readonly o: ViesOptions) {}

  async check(countryCode: string, vatNumber: string): Promise<ViesResult> {
    const cid = this.o.correlationId?.() ?? `vies-${++this.seq}`;
    if (!/^[A-Z]{2}$/.test(countryCode) || !/^[0-9A-Za-z+*.]{2,14}$/.test(vatNumber)) {
      throw new Error('niepoprawny kod kraju lub numer VAT');
    }
    const res = await this.o.transport.request({
      method: 'GET',
      path: `/taxation_customs/vies/rest-api/ms/${countryCode}/vat/${vatNumber}`,
      headers: { accept: 'application/json' },
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('VIES', res.status, res.headers, cid, 'check'));
    }
    let json: unknown;
    try {
      json = JSON.parse(res.body);
    } catch {
      json = null;
    }
    const p = Resp.safeParse(json);
    if (!p.success) {
      throw new ConnectorApiError(mapHttpError('VIES', 502, {}, cid, 'check: odpowiedz niezgodna ze schematem'));
    }
    // VIES zwraca 200 z userError (np. MS_UNAVAILABLE) gdy panstwo czlonkowskie nie odpowiada: to awaria, nie "niewazny".
    if (p.data.userError && p.data.userError !== 'VALID' && p.data.userError !== 'INVALID') {
      throw new ConnectorApiError(mapHttpError('VIES', 503, {}, cid, `check: ${p.data.userError}`));
    }
    const name = p.data.name && p.data.name !== '---' ? p.data.name : null;
    return { valid: p.data.isValid, name };
  }
}

export { connectorManifest } from './manifest.js';

export const VIES_BASE_URL = 'https://ec.europa.eu';

/** Fabryka: realny transport (FetchHttpTransport, timeout 20 s, redirect tylko w obrebie hosta). */
export function createViesConnector(opts: { fetchImpl?: typeof fetch } = {}): ViesConnector {
  return new ViesConnector({
    transport: new FetchHttpTransport(VIES_BASE_URL, {
      timeoutMs: 20_000,
      ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}),
    }),
  });
}
