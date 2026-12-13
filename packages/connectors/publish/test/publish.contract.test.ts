import { describe, expect, it } from 'vitest';
import {
  ConnectorApiError,
  RecordingTransport,
  ReplayTransport,
  assertMode,
  type RecordedExchange,
} from '@acos/connector-sdk';
import {
  FakePublishConnector,
  InMemoryIdempotencyStore,
  PublishConnector,
  connectorManifest,
  type ChannelConfig,
  type PublishOptions,
  type SmtpPort,
} from '../src/index.js';

const noSleep = async () => {};
const secrets = { get: async () => Buffer.from('SECRET-VALUE', 'utf8') };

function channel(cfg: ChannelConfig): PublishOptions['channels'] {
  return { [cfg.kind]: cfg };
}
function make(opts: Partial<PublishOptions>): PublishConnector {
  return new PublishConnector({ channels: {}, secrets, ...opts });
}

// Tresci zapytan takie, jak buduje je source (status: draft, published: false, private).
const wpBody = '{"title":"t","content":"b","status":"draft"}';
const fbBody = '{"message":"b","published":false}';
const liAuthor = 'urn:li:organization:acme';
const liBody = JSON.stringify({
  author: liAuthor,
  commentary: 'b',
  visibility: 'PUBLIC',
  distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
  lifecycleState: 'PUBLISHED',
  isReshareDisabledByAuthor: false,
});
const ytBody = '{"snippet":{"title":"t","description":"b"},"status":{"privacyStatus":"private"}}';

describe('manifest', () => {
  it('flaga ACOS_PUBLISH_ENABLED i tryby draft/execute', () => {
    expect(connectorManifest.flag).toBe('ACOS_PUBLISH_ENABLED');
    expect(connectorManifest.direction).toBe('out');
    expect(connectorManifest.modes).toContain('draft');
    expect(connectorManifest.modes).toContain('execute');
  });
});

describe('atrapa (FakePublishConnector)', () => {
  it('zawsze tryb draft, bez sieci', async () => {
    const c = new FakePublishConnector();
    const r = await c.publish({ channel: 'linkedin', title: 't', body: 'b' });
    expect(r.status).toBe('drafted');
    expect(r.reused).toBe(false);
    expect(r.url).toBeNull();
  });
  it('dwa razy to samo = jeden skutek', async () => {
    const c = new FakePublishConnector();
    const a = await c.publish({ channel: 'youtube', title: 'x', body: 'y' });
    const b = await c.publish({ channel: 'youtube', title: 'x', body: 'y' });
    expect(b.reused).toBe(true);
    expect(b.ref).toBe(a.ref);
  });
});

describe('tryb draft (domyslny)', () => {
  it('nie trafia do sieci, zwraca szkic', async () => {
    // Transport rzuci blad, gdyby wogole zostal wezwany.
    const throwTransport = { request: async () => { throw new Error('brak sieci w trybie draft'); } };
    const c = make({ mode: 'draft', channels: channel({ kind: 'linkedin', authorUrn: 'urn:li:person:x', tokenSecret: 't', transport: throwTransport }) });
    const r = await c.publish({ channel: 'linkedin', title: 't', body: 'b' });
    expect(r.status).toBe('drafted');
    expect(r.url).toBeNull();
  });
});

describe('tryb execute: bramka', () => {
  it('execute bez gate rzuc (fail closed)', () => {
    expect(() => make({ mode: 'execute' })).toThrow();
  });
  it('execute z gate przechodzi', () => {
    expect(() => make({ mode: 'execute', gates: { executeAllowed: true } })).not.toThrow();
  });
  it('assertMode zgadza sie z trybem', () => {
    expect(() => assertMode('out', 'draft')).not.toThrow();
    expect(() => assertMode('out', 'execute')).toThrow();
  });
});

describe('execute per kanal (ReplayTransport)', () => {
  it('wordpress: POST /wp-json/wp/v2/posts -> ref wp-post + link', async () => {
    const ex: RecordedExchange = {
      request: { method: 'POST', path: '/wp-json/wp/v2/posts', body: wpBody },
      response: { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 42, link: 'https://blog.example/p/42' }) },
    };
    const c = make({
      mode: 'execute',
      gates: { executeAllowed: true },
      sleep: noSleep,
      idempotency: new InMemoryIdempotencyStore(),
      channels: channel({ kind: 'wordpress', siteUrl: 'https://blog.example', usernameSecret: 'u', appPasswordSecret: 'p', transport: new ReplayTransport([ex]) }),
    });
    const r = await c.publish({ channel: 'wordpress', title: 't', body: 'b' });
    expect(r.status).toBe('published');
    expect(r.ref).toBe('wp-post-42');
    expect(r.url).toBe('https://blog.example/p/42');
  });

  it('facebook: POST /{gv}/{page}/posts z body JSON published:false', async () => {
    const ex: RecordedExchange = {
      request: { method: 'POST', path: '/v23.0/PAGE/posts', body: fbBody },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'POST_ID' }) },
    };
    const c = make({
      mode: 'execute',
      gates: { executeAllowed: true },
      sleep: noSleep,
      idempotency: new InMemoryIdempotencyStore(),
      channels: channel({ kind: 'facebook', pageId: 'PAGE', tokenSecret: 't', transport: new ReplayTransport([ex]) }),
    });
    const r = await c.publish({ channel: 'facebook', title: 't', body: 'b' });
    expect(r.ref).toBe('fb-post-POST_ID');
    expect(r.url).toBe('https://www.facebook.com/PAGE/posts/POST_ID');
  });

  it('linkedin: POST /rest/posts z naglowkami -> urn z naglowka', async () => {
    const ex: RecordedExchange = {
      request: { method: 'POST', path: '/rest/posts', body: liBody },
      response: { status: 201, headers: { 'x-restli-id': 'urn:li:share:ABCD' }, body: '' },
    };
    const c = make({
      mode: 'execute',
      gates: { executeAllowed: true },
      sleep: noSleep,
      idempotency: new InMemoryIdempotencyStore(),
      channels: channel({ kind: 'linkedin', authorUrn: liAuthor, tokenSecret: 't', transport: new ReplayTransport([ex]) }),
    });
    const r = await c.publish({ channel: 'linkedin', title: 't', body: 'b' });
    expect(r.ref).toBe('urn:li:share:ABCD');
    expect(r.url).toBe('https://www.linkedin.com/feed/update/urn:li:share:ABCD/');
  });

  it('youtube: POST videos?part=snippet,status, domyslnie private', async () => {
    const ex: RecordedExchange = {
      request: { method: 'POST', path: '/youtube/v3/videos?part=snippet,status', body: ytBody },
      response: { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 'VID' }) },
    };
    const c = make({
      mode: 'execute',
      gates: { executeAllowed: true },
      sleep: noSleep,
      idempotency: new InMemoryIdempotencyStore(),
      channels: channel({ kind: 'youtube', tokenSecret: 't', transport: new ReplayTransport([ex]) }),
    });
    const r = await c.publish({ channel: 'youtube', title: 't', body: 'b' });
    expect(r.ref).toBe('yt-video-VID');
    expect(r.url).toBe('https://www.youtube.com/watch?v=VID');
  });

  it('youtube: tytul > 100 znakow = blad walidacyjny', async () => {
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'youtube', tokenSecret: 't', transport: new ReplayTransport([]) }) });
    await expect(c.publish({ channel: 'youtube', title: 'a'.repeat(101), body: 'b' })).rejects.toThrow();
  });

  it('email: SmtpPort deliver -> ref email-', async () => {
    const smtp: SmtpPort = { deliver: async (m) => { expect(m.subject).toBe('t'); return { messageId: 'MSG' }; } };
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'email', smtp }) });
    const r = await c.publish({ channel: 'email', title: 't', body: 'b', to: 'to@example.invalid' });
    expect(r.ref).toBe('email-MSG');
    expect(r.status).toBe('published');
  });
});

describe('mapowanie bledow (execute)', () => {
  it('404 -> ConnectorApiError', async () => {
    const ex: RecordedExchange = { request: { method: 'POST', path: '/wp-json/wp/v2/posts', body: wpBody }, response: { status: 404, headers: {}, body: 'not found' } };
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'wordpress', siteUrl: 'https://b.example', usernameSecret: 'u', appPasswordSecret: 'p', transport: new ReplayTransport([ex]) }) });
    await expect(c.publish({ channel: 'wordpress', title: 't', body: 'b' })).rejects.toBeInstanceOf(ConnectorApiError);
  });

  it('429 -> RETRY (Retry-After) i sukces po powtorzeniu', async () => {
    const path = '/wp-json/wp/v2/posts';
    const exs: RecordedExchange[] = [
      { request: { method: 'POST', path, body: wpBody }, response: { status: 429, headers: { 'retry-after': '1' }, body: 'slow down' } },
      { request: { method: 'POST', path, body: wpBody }, response: { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 7, link: 'https://b.example/p/7' }) } },
    ];
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'wordpress', siteUrl: 'https://b.example', usernameSecret: 'u', appPasswordSecret: 'p', transport: new ReplayTransport(exs) }) });
    const r = await c.publish({ channel: 'wordpress', title: 't', body: 'b' });
    expect(r.status).toBe('published');
    expect(r.ref).toBe('wp-post-7');
  });

  it('5xx -> UNAVAILABLE bez ponowienia (brak serwerowej idempotencji)', async () => {
    const ex: RecordedExchange = { request: { method: 'POST', path: '/wp-json/wp/v2/posts', body: wpBody }, response: { status: 503, headers: {}, body: 'unavailable' } };
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'wordpress', siteUrl: 'https://b.example', usernameSecret: 'u', appPasswordSecret: 'p', transport: new ReplayTransport([ex]) }) });
    await expect(c.publish({ channel: 'wordpress', title: 't', body: 'b' })).rejects.toBeInstanceOf(ConnectorApiError);
  });
});

describe('idempotencja (execute): dwa razy to samo = jeden skutek', () => {
  it('powtarzenie z tego samego klucza nie trafia ponownie do sieci', async () => {
    const ex: RecordedExchange = { request: { method: 'POST', path: '/rest/posts', body: liBody }, response: { status: 201, headers: { 'x-restli-id': 'urn:li:share:Z' }, body: '' } };
    const idem = new InMemoryIdempotencyStore();
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: idem, channels: channel({ kind: 'linkedin', authorUrn: liAuthor, tokenSecret: 't', transport: new ReplayTransport([ex]) }) });
    const a = await c.publish({ channel: 'linkedin', title: 't', body: 'b', idempotencyKey: 'k1' });
    const b = await c.publish({ channel: 'linkedin', title: 't', body: 'b', idempotencyKey: 'k1' });
    expect(a.reused).toBe(false);
    expect(b.reused).toBe(true);
    expect(b.ref).toBe(a.ref);
  });
});

describe('sekret nie trafia do nagrania (RecordingTransport)', () => {
  it('naglowek authorization jest wyczyszczony z nagrania', async () => {
    const ex: RecordedExchange = { request: { method: 'POST', path: '/wp-json/wp/v2/posts', body: wpBody }, response: { status: 201, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: 1, link: 'https://b.example/p/1' }) } };
    const recorded: RecordedExchange[] = [];
    const rec = new RecordingTransport(new ReplayTransport([ex]), (e) => recorded.push(e));
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'wordpress', siteUrl: 'https://b.example', usernameSecret: 'u', appPasswordSecret: 'p', transport: rec }) });
    await c.publish({ channel: 'wordpress', title: 't', body: 'b' });
    expect(recorded).toHaveLength(1);
    expect(recorded[0]?.request.headers?.['authorization']).toBeUndefined();
    expect(JSON.stringify(recorded)).not.toContain('SECRET-VALUE');
  });
});

describe('walidacja tresci', () => {
  it('brak tresci = blad', async () => {
    const c = make({ mode: 'draft', channels: channel({ kind: 'facebook', pageId: 'P', tokenSecret: 't', transport: new ReplayTransport([]) }) });
    await expect(c.publish({ channel: 'facebook', title: 't', body: '' })).rejects.toThrow();
  });
  it('brak adresu odbiorcy w email = blad', async () => {
    const smtp: SmtpPort = { deliver: async () => ({ messageId: 'M' }) };
    const c = make({ mode: 'execute', gates: { executeAllowed: true }, sleep: noSleep, idempotency: new InMemoryIdempotencyStore(), channels: channel({ kind: 'email', smtp }) });
    await expect(c.publish({ channel: 'email', title: 't', body: 'b' })).rejects.toThrow();
  });
});
