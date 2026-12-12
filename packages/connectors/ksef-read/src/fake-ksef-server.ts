import type { HttpRequest, HttpResponse, HttpTransport } from '@acos/connector-sdk';

/** Numery referencyjne i challenge KSeF 2.0 maja 36 znakow. */
const AUTH_REF = '00000000-0000-4000-8000-000000000001';
const CHALLENGE = '00000000-0000-4000-8000-0000000000c1';

/** Deterministyczny sztuczny serwer KSeF do generowania nagran syntetycznych (do czasu G4). */
export class FakeKsefServer implements HttpTransport {
  private accessCalls = 0;
  constructor(
    private readonly invoices: readonly { ksefNumber: string; number: string; issueDate: string; sellerNip: string; gross: string; currency: string; xml: string }[],
    private readonly opts: { expireAccessAfter?: number } = {},
  ) {}

  async request(req: HttpRequest): Promise<HttpResponse> {
    const json = (status: number, body: unknown, headers: Record<string, string> = {}): HttpResponse => ({
      status,
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    });
    const p = req.path;
    if (req.method === 'POST' && p === '/auth/challenge') return json(200, { challenge: CHALLENGE, timestampMs: 1_700_000_000_000 });
    if (req.method === 'POST' && p === '/auth/ksef-token') {
      return json(200, { referenceNumber: AUTH_REF, authenticationToken: { token: 'authn-token' } });
    }
    if (req.method === 'GET' && p === `/auth/${AUTH_REF}`) return json(200, { status: { code: 200 } });
    if (req.method === 'POST' && (p === '/auth/token/redeem' || p === '/auth/token/refresh')) {
      return json(200, {
        accessToken: { token: `access-${p.endsWith('redeem') ? 'a' : 'b'}`, validUntil: '2026-12-01T12:00:00.000Z' },
        refreshToken: { token: 'refresh-1', validUntil: '2026-12-08T12:00:00.000Z' },
      });
    }
    this.accessCalls++;
    if (this.opts.expireAccessAfter !== undefined && this.accessCalls === this.opts.expireAccessAfter) {
      return json(401, { code: 'expired' });
    }
    if (req.method === 'POST' && p.startsWith('/invoices/query/metadata')) {
      const offset = Number(/pageOffset=(\d+)/.exec(p)?.[1] ?? '0');
      const size = Number(/pageSize=(\d+)/.exec(p)?.[1] ?? '100');
      const page = this.invoices.slice(offset * size, offset * size + size);
      return json(200, {
        hasMore: (offset + 1) * size < this.invoices.length,
        invoices: page.map((i) => ({
          ksefNumber: i.ksefNumber,
          invoiceNumber: i.number,
          issueDate: i.issueDate,
          seller: { nip: i.sellerNip },
          grossAmount: Number(i.gross),
          currency: i.currency,
        })),
      });
    }
    const m = /^\/invoices\/ksef\/(.+)$/.exec(p);
    if (req.method === 'GET' && m) {
      const inv = this.invoices.find((i) => i.ksefNumber === m[1]);
      if (!inv) return json(404, { code: 'not_found' });
      return { status: 200, headers: { 'content-type': 'application/xml' }, body: inv.xml };
    }
    return json(404, { code: 'not_found' });
  }
}
