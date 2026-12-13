import type { HttpRequest, HttpResponse, HttpTransport } from './transport.js';

export interface FetchHttpTransportOptions {
  /** Domyslnie 30000 ms. */
  timeoutMs?: number;
  defaultHeaders?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export class TransportError extends Error {
  constructor(
    public readonly kind: 'timeout' | 'redirect_blocked' | 'network' | 'bad_url',
    message: string,
  ) {
    super(message);
    this.name = 'TransportError';
  }
}

const MAX_REDIRECTS = 5;

/**
 * Transport oparty o wbudowany fetch. Timeout, przekierowania tylko w obrebie hosta bazowego
 * (naglowki, w tym authorization, nie wyciekaja na inny host). Nie loguje naglowkow.
 */
export class FetchHttpTransport implements HttpTransport {
  private readonly base: URL;
  private readonly timeoutMs: number;
  private readonly defaultHeaders: Record<string, string>;
  private readonly fetchImpl: typeof fetch;

  constructor(baseUrl: string, opts: FetchHttpTransportOptions = {}) {
    try {
      this.base = new URL(baseUrl);
    } catch {
      throw new TransportError('bad_url', 'nieprawidlowy adres bazowy');
    }
    this.timeoutMs = opts.timeoutMs ?? 30_000;
    this.defaultHeaders = opts.defaultHeaders ?? {};
    this.fetchImpl = opts.fetchImpl ?? fetch;
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const baseStr = this.base.toString().replace(/\/$/, '');
    let url = new URL(baseStr + (req.path.startsWith('/') ? req.path : `/${req.path}`));
    if (url.host !== this.base.host) throw new TransportError('bad_url', 'sciezka wskazuje inny host');
    const headers = { ...this.defaultHeaders, ...(req.headers ?? {}) };
    let method: string = req.method;
    let body = req.body;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), this.timeoutMs);
      let res: Response;
      try {
        res = await this.fetchImpl(url, {
          method,
          headers,
          ...(body !== undefined ? { body } : {}),
          redirect: 'manual',
          signal: ac.signal,
        });
      } catch (e) {
        if (ac.signal.aborted) throw new TransportError('timeout', `przekroczono timeout ${this.timeoutMs} ms`);
        throw new TransportError('network', `blad sieci: ${e instanceof Error ? e.name : 'unknown'}`);
      } finally {
        clearTimeout(timer);
      }

      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        const next = new URL(res.headers.get('location') as string, url);
        if (next.host !== this.base.host || next.protocol !== this.base.protocol) {
          throw new TransportError('redirect_blocked', 'przekierowanie poza host bazowy zablokowane');
        }
        if (res.status === 303 || ((res.status === 301 || res.status === 302) && method === 'POST')) {
          method = 'GET';
          body = undefined;
        }
        url = next;
        continue;
      }

      const outHeaders: Record<string, string> = {};
      res.headers.forEach((v, k) => {
        outHeaders[k.toLowerCase()] = v;
      });
      return { status: res.status, headers: outHeaders, body: await res.text() };
    }
    throw new TransportError('redirect_blocked', 'zbyt wiele przekierowan');
  }
}
