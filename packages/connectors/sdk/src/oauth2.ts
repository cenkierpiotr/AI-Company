import { ConnectorApiError, mapHttpError } from './errors.js';
import type { HttpTransport } from './transport.js';

/** Minimalny odczyt sekretow; zgodny strukturalnie z SecretStore z @acos/crypto. */
export interface SecretStore {
  get(name: string): Promise<Buffer>;
}

export interface OAuth2Config {
  /** Pelny URL endpointu tokenu (host musi zgadzac sie z transportem tokenowym). */
  tokenUrl: string;
  clientId: string;
  secrets: SecretStore;
  grant: 'client_credentials' | 'refresh_token';
  scopes?: string[];
  /** Nazwa sekretu z client_secret; domyslnie `oauth2:<clientId>:client_secret`. */
  clientSecretName?: string;
  /** Nazwa sekretu z refresh_token; domyslnie `oauth2:<clientId>:refresh_token`. */
  refreshTokenName?: string;
  /** Transport do wywolan endpointu tokenu (baseUrl = origin tokenUrl). Domyslnie fetch. */
  transport?: HttpTransport;
  now?: () => number;
}

const SKEW_MS = 60_000;

/** Klient OAuth2 z cache tokenu i odnowieniem 60 s przed wygasnieciem. Nie loguje tokenow. */
export class OAuth2Client {
  private token: { value: string; expiresAt: number } | null = null;
  private inflight: Promise<string> | null = null;

  constructor(private readonly cfg: OAuth2Config) {}

  getAccessToken(): Promise<string> {
    const now = (this.cfg.now ?? Date.now)();
    if (this.token && now < this.token.expiresAt - SKEW_MS) return Promise.resolve(this.token.value);
    this.inflight ??= this.fetchToken().finally(() => {
      this.inflight = null;
    });
    return this.inflight;
  }

  /** Uniewaznia cache (np. po 401 od API). */
  invalidate(): void {
    this.token = null;
  }

  private async fetchToken(): Promise<string> {
    const { cfg } = this;
    const url = new URL(cfg.tokenUrl);
    const secretName = cfg.clientSecretName ?? `oauth2:${cfg.clientId}:client_secret`;
    const params = new URLSearchParams({ grant_type: cfg.grant, client_id: cfg.clientId });
    params.set('client_secret', (await cfg.secrets.get(secretName)).toString('utf8'));
    if (cfg.grant === 'refresh_token') {
      const rtName = cfg.refreshTokenName ?? `oauth2:${cfg.clientId}:refresh_token`;
      params.set('refresh_token', (await cfg.secrets.get(rtName)).toString('utf8'));
    }
    if (cfg.scopes?.length) params.set('scope', cfg.scopes.join(' '));

    let transport = cfg.transport;
    if (!transport) {
      const { FetchHttpTransport } = await import('./fetch-transport.js');
      transport = new FetchHttpTransport(url.origin);
    }
    const res = await transport.request({
      method: 'POST',
      path: url.pathname + url.search,
      headers: { 'content-type': 'application/x-www-form-urlencoded', accept: 'application/json' },
      body: params.toString(),
    });
    if (res.status < 200 || res.status >= 300) {
      throw new ConnectorApiError(mapHttpError('oauth2', res.status, res.headers, 'oauth2-token', 'pobranie tokenu'));
    }
    let parsed: { access_token?: unknown; expires_in?: unknown };
    try {
      parsed = JSON.parse(res.body) as typeof parsed;
    } catch {
      throw new ConnectorApiError(mapHttpError('oauth2', 502, {}, 'oauth2-token', 'odpowiedz tokenu nie jest JSON'));
    }
    if (typeof parsed.access_token !== 'string' || parsed.access_token === '') {
      throw new ConnectorApiError(mapHttpError('oauth2', 502, {}, 'oauth2-token', 'brak access_token'));
    }
    const expiresIn = typeof parsed.expires_in === 'number' ? parsed.expires_in : 3600;
    this.token = { value: parsed.access_token, expiresAt: (cfg.now ?? Date.now)() + expiresIn * 1000 };
    return this.token.value;
  }
}
