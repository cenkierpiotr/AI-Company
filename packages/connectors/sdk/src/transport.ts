export interface HttpRequest {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  /** Sciezka wraz z query, bez hosta. */
  path: string;
  headers?: Record<string, string>;
  body?: string;
}

export interface HttpResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export interface HttpTransport {
  request(req: HttpRequest): Promise<HttpResponse>;
}

export interface RecordedExchange {
  request: { method: HttpRequest['method']; path: string; headers?: Record<string, string>; body?: string };
  response: HttpResponse;
}

// Naglowki, ktore moga niesc sekrety lub sesje: nigdy nie trafiaja do nagran.
const SENSITIVE_HEADERS = new Set(['authorization', 'cookie', 'set-cookie', 'x-api-key', 'proxy-authorization']);

function scrubHeaders(h: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!h) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(h)) {
    if (!SENSITIVE_HEADERS.has(k.toLowerCase())) out[k.toLowerCase()] = v;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

/** Owija prawdziwy transport i zapisuje wymiany (tylko srodowisko testowe, okno dzienne). */
export class RecordingTransport implements HttpTransport {
  constructor(
    private readonly inner: HttpTransport,
    private readonly sink: (e: RecordedExchange) => void,
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    const res = await this.inner.request(req);
    const reqHeaders = scrubHeaders(req.headers);
    const request: RecordedExchange['request'] = { method: req.method, path: req.path };
    if (reqHeaders) request.headers = reqHeaders;
    if (req.body !== undefined) request.body = req.body;
    this.sink({ request, response: { status: res.status, headers: scrubHeaders(res.headers) ?? {}, body: res.body } });
    return res;
  }
}

function keyOf(r: { method: string; path: string; body?: string | undefined }): string {
  return `${r.method} ${r.path} ${r.body ?? ''}`;
}

/** Odtwarza nagrania w kolejnosci per klucz (metoda, sciezka, tresc); bez sieci. */
export class ReplayTransport implements HttpTransport {
  private readonly queues = new Map<string, HttpResponse[]>();
  constructor(exchanges: readonly RecordedExchange[]) {
    for (const e of exchanges) {
      const k = keyOf(e.request);
      const q = this.queues.get(k) ?? [];
      q.push(e.response);
      this.queues.set(k, q);
    }
  }

  async request(req: HttpRequest): Promise<HttpResponse> {
    const q = this.queues.get(keyOf(req));
    const next = q?.shift();
    if (!next) throw new Error(`brak nagrania dla ${req.method} ${req.path}`);
    return next;
  }
}
