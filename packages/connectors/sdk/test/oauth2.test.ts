import { describe, expect, it } from 'vitest';
import { ConnectorApiError, OAuth2Client, type HttpRequest, type HttpTransport } from '../src/index.js';

const secrets = {
  async get(name: string) {
    const m: Record<string, string> = {
      'oauth2:cid:client_secret': 'S3CRET',
      'oauth2:cid:refresh_token': 'RT1',
    };
    if (!(name in m)) throw new Error('brak');
    return Buffer.from(m[name] as string);
  },
};

function fake(responses: Array<{ status: number; body: string }>) {
  const reqs: HttpRequest[] = [];
  const t: HttpTransport = {
    async request(r) {
      reqs.push(r);
      const x = responses.shift() ?? { status: 500, body: '' };
      return { status: x.status, headers: {}, body: x.body };
    },
  };
  return { t, reqs };
}

describe('OAuth2Client', () => {
  it('client_credentials: pobiera token, cache, odnawia 60 s przed wygasnieciem', async () => {
    let now = 0;
    const { t, reqs } = fake([
      { status: 200, body: '{"access_token":"A1","expires_in":3600}' },
      { status: 200, body: '{"access_token":"A2","expires_in":3600}' },
    ]);
    const c = new OAuth2Client({ tokenUrl: 'https://auth.example.com/oauth/token', clientId: 'cid', secrets, grant: 'client_credentials', scopes: ['a', 'b'], transport: t, now: () => now });
    expect(await c.getAccessToken()).toBe('A1');
    now = 3_500_000;
    expect(await c.getAccessToken()).toBe('A1');
    expect(reqs).toHaveLength(1);
    now = 3_541_000; // < 60 s do wygasniecia (3 600 000)
    expect(await c.getAccessToken()).toBe('A2');
    expect(reqs).toHaveLength(2);
    expect(reqs[0]?.path).toBe('/oauth/token');
    const p = new URLSearchParams(reqs[0]?.body);
    expect(p.get('grant_type')).toBe('client_credentials');
    expect(p.get('scope')).toBe('a b');
  });

  it('refresh_token: wysyla refresh_token', async () => {
    const { t, reqs } = fake([{ status: 200, body: '{"access_token":"A","expires_in":60}' }]);
    const c = new OAuth2Client({ tokenUrl: 'https://auth.example.com/t', clientId: 'cid', secrets, grant: 'refresh_token', transport: t });
    await c.getAccessToken();
    expect(new URLSearchParams(reqs[0]?.body).get('refresh_token')).toBe('RT1');
  });

  it('wspolbiezne wywolania robia jedno zadanie', async () => {
    const { t, reqs } = fake([{ status: 200, body: '{"access_token":"A","expires_in":3600}' }]);
    const c = new OAuth2Client({ tokenUrl: 'https://auth.example.com/t', clientId: 'cid', secrets, grant: 'client_credentials', transport: t });
    await Promise.all([c.getAccessToken(), c.getAccessToken()]);
    expect(reqs).toHaveLength(1);
  });

  it('blad 401 jest mapowany, a komunikat nie zawiera sekretu', async () => {
    const { t } = fake([{ status: 401, body: '{"error":"invalid_client","detail":"S3CRET"}' }]);
    const c = new OAuth2Client({ tokenUrl: 'https://auth.example.com/t', clientId: 'cid', secrets, grant: 'client_credentials', transport: t });
    const e = await c.getAccessToken().catch((x: unknown) => x);
    expect(e).toBeInstanceOf(ConnectorApiError);
    expect(JSON.stringify((e as ConnectorApiError).actionable)).not.toContain('S3CRET');
  });

  it('niepoprawna odpowiedz bez access_token to blad', async () => {
    const { t } = fake([{ status: 200, body: '{}' }]);
    const c = new OAuth2Client({ tokenUrl: 'https://auth.example.com/t', clientId: 'cid', secrets, grant: 'client_credentials', transport: t });
    await expect(c.getAccessToken()).rejects.toBeInstanceOf(ConnectorApiError);
  });
});
