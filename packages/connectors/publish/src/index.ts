import { createHash } from 'node:crypto';
import { z } from 'zod';
import {
  ConnectorApiError,
  FetchHttpTransport,
  assertMode,
  mapHttpError,
  withRetry,
  type Connector,
  type ConnectorMode,
  type HttpRequest,
  type HttpResponse,
  type HttpTransport,
  type ModeGates,
  type SecretStore,
} from '@acos/connector-sdk';
export { API_VERSION, connectorManifest } from './manifest.js';

/**
 * Konektor publikacji wychodzacej (OUT). Dostepne kanaly:
 * - `wordpress`  - WordPress REST API (aplikacyjne hasla, /wp/v2/posts)
 * - `facebook`   - Facebook Graph API (token strony, /{page}/posts)
 * - `linkedin`   - LinkedIn Community Management API (Bearer + X-Restli-*)
 * - `youtube`    - YouTube Data API v3 (Bearer, videos.insert)
 * - `email`      - SMTP (wstrzymany SmtpPort, bez HTTP)
 *
 * Tryb domyslny `draft`: zadna akcja nie trafia do sieci, powstaje tylko szkic.
 * Tryb `execute` wymaga `assertMode` z `gates.executeAllowed=true` (akceptacja czlowieka)
 * i jest idempotentny po kluczu - "dwie razy to samo = jeden skutek".
 * Status: zbudowany wg dokumentacji, niezweryfikowany na zywio.
 */

export type PublishChannelKind = 'wordpress' | 'facebook' | 'linkedin' | 'youtube' | 'email';

export const DEFAULT_GRAPH_VERSION = 'v23.0';
export const DEFAULT_LINKEDIN_VERSION = '202611';

/** Dostawca YouTube zawsze tworzony jako prywatny (private) w trybie execute; publikacja wymaga dalszej decyzji. */
export const DEFAULT_YOUTUBE_PRIVACY = 'private';

/** Limity z dokumentacji dostawcow (walidacja fail-fast przed wysylka). */
const LIMITS = {
  youtubeTitle: 100,
  youtubeDescription: 5000,
  youtubeTags: 500,
} as const;

/** Zawartosc publikacji - tomy pierwszoplanowe (agenci), nie tre zewnatrz. */
export interface PublishContent {
  channel: PublishChannelKind;
  title: string;
  /** Wolny tekst / HTML tresci. */
  body: string;
  /** Opcjonalny link docelowy (np. landing). */
  link?: string;
  /** Tylko `email`: adres odbiorcy. */
  to?: string;
  /** Tylko `email`: nadawca. */
  from?: string;
  /** YouTube: prywatnosc (private domyslnie, nigdy public bez decyzji czlowieka). */
  privacy?: 'private' | 'unlisted' | 'public';
  /** Wlasny klucz idempotencji; domyslnie wyliczany deterministycznie. */
  idempotencyKey?: string;
}

export interface PublishReceipt {
  channel: PublishChannelKind;
  /** Referencja dostawcy (id, urn, message id) lub referencja szkicu. */
  ref: string;
  /** Ostateczny adres opublikowanej tresci; null gdy niezrozumialy lub szkic. */
  url: string | null;
  status: 'drafted' | 'published';
  /** true gdy oparto o wczeniejszy zapis tego samego klucza idempotencji. */
  reused: boolean;
}

export interface PublishPort {
  publish(content: PublishContent): Promise<PublishReceipt>;
}

/** Minimalny dostawca SMTP (bez szczeglow - autentykacja i host w samym porcie). */
export interface SmtpPort {
  deliver(msg: { to: string; from: string; subject: string; text: string; html?: string }): Promise<{ messageId: string }>;
}

/** Klucz i referencje kanalu (dane sekretowe zostaja w SecretStore, tu tylko nazwy kluczy). */
export type ChannelConfig =
  | { kind: 'wordpress'; siteUrl: string; usernameSecret: string; appPasswordSecret: string; transport: HttpTransport }
  | { kind: 'facebook'; pageId: string; tokenSecret: string; graphVersion?: string; transport: HttpTransport }
  | { kind: 'linkedin'; authorUrn: string; tokenSecret: string; linkedinVersion?: string; transport: HttpTransport }
  | { kind: 'youtube'; tokenSecret: string; transport: HttpTransport }
  | { kind: 'email'; smtp: SmtpPort; defaultFrom?: string };

export interface PublishOptions {
  channels: Partial<Record<PublishChannelKind, ChannelConfig>>;
  secrets: SecretStore;
  mode?: ConnectorMode;
  gates?: ModeGates;
  idempotency?: IdempotencyStore;
  correlationId?: () => string;
  sleep?: (ms: number) => Promise<void>;
  retry?: { maxAttempts: number; baseMs: number };
}

/** Magazyn idempotencji; produkcyjnie tabela w Postgresie (Z1), domyslnie pamiec procesu. */
export interface IdempotencyStore {
  get(key: string): Promise<PublishReceipt | null>;
  set(key: string, receipt: PublishReceipt): Promise<void>;
}

export class InMemoryIdempotencyStore implements IdempotencyStore {
  private readonly m = new Map<string, PublishReceipt>();
  async get(key: string): Promise<PublishReceipt | null> {
    return this.m.get(key) ?? null;
  }
  async set(key: string, receipt: PublishReceipt): Promise<void> {
    this.m.set(key, receipt);
  }
}

/** Bledy, ktore `withRetry` nie ma powtarzac (zapis bez serwerowej idempotencji). */
class NoRetry extends Error {
  constructor(public readonly inner: unknown) {
    super('no-retry');
  }
}

const ContentSchema = z.object({
  channel: z.enum(['wordpress', 'facebook', 'linkedin', 'youtube', 'email']),
  title: z.string().min(1),
  body: z.string(),
  link: z.string().optional(),
  to: z.string().email().optional(),
  from: z.string().optional(),
  privacy: z.enum(['private', 'unlisted', 'public']).optional(),
  idempotencyKey: z.string().optional(),
});

function shortHash(s: string): string {
  return createHash('sha256').update(s).digest('hex').slice(0, 16);
}

function idempotencyKeyOf(c: PublishContent): string {
  if (c.idempotencyKey) return c.idempotencyKey;
  return shortHash(`${c.channel}|${c.title}|${c.body}|${c.to ?? ''}|${c.privacy ?? ''}`);
}

function stripSlash(u: string): string {
  return u.replace(/\/+$/, '');
}

/** Zbudowanie zapytania (HTTP) lub operacji SMTP na podstawie kontenera i tresci. Bez sieci. */
type Built =
  | { type: 'http'; method: HttpRequest['method']; path: string; headers: Record<string, string>; body: string }
  | { type: 'smtp'; to: string; from: string; subject: string; text: string };

async function build(cfg: ChannelConfig, c: PublishContent, secrets: SecretStore): Promise<Built> {
  switch (cfg.kind) {
    case 'wordpress': {
      if (!c.body) throw new Error('wordpress: brak tresci publikacji');
      const user = (await secrets.get(cfg.usernameSecret)).toString('utf8').trim();
      const app = (await secrets.get(cfg.appPasswordSecret)).toString('utf8').trim();
      if (!user || !app) throw new Error('wordpress: brak nazwy uzytkownika lub hasla aplikacji');
      let site: URL;
      try {
        site = new URL(stripSlash(cfg.siteUrl));
      } catch {
        throw new Error('wordpress: nieprawidlowy adres serwisu');
      }
      if (site.protocol !== 'https:') throw new Error('wordpress: wymagany adres https serwisu');
      // Auth: HTTP Basic z aplikacyjnym haslem (REST WordPress). Nigdy w kodzie ani nagraniu.
      const auth = Buffer.from(`${user}:${app}`).toString('base64');
      // Zawsze szkic (status: draft) - nawet tryb execute nie publikuje bez dalszej akceptacji czlowieka.
      const body = JSON.stringify({ title: c.title, content: c.body, status: 'draft' });
      return {
        type: 'http',
        method: 'POST',
        path: '/wp-json/wp/v2/posts',
        headers: { authorization: `Basic ${auth}`, 'content-type': 'application/json', accept: 'application/json' },
        body,
      };
    }
    case 'facebook': {
      if (!c.body) throw new Error('facebook: brak tresci (message)');
      const token = (await secrets.get(cfg.tokenSecret)).toString('utf8').trim();
      if (!token) throw new Error('facebook: brak tokenu strony');
      // published=false: post nieopublikowany (szkic strony). Tre w body JSON, nie w query (logi scieek).
      const payload: Record<string, unknown> = { message: c.body, published: false };
      if (c.link) payload['link'] = c.link;
      const gv = cfg.graphVersion ?? DEFAULT_GRAPH_VERSION;
      return {
        type: 'http',
        method: 'POST',
        path: `/${gv}/${encodeURIComponent(cfg.pageId)}/posts`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      };
    }
    case 'linkedin': {
      if (!c.body) throw new Error('linkedin: brak tresci (commentary)');
      const token = (await secrets.get(cfg.tokenSecret)).toString('utf8').trim();
      if (!token) throw new Error('linkedin: brak tokenu');
      const payload: Record<string, unknown> = {
        author: cfg.authorUrn,
        commentary: c.body,
        visibility: 'PUBLIC',
        distribution: { feedDistribution: 'MAIN_FEED', targetEntities: [], thirdPartyDistributionChannels: [] },
        lifecycleState: 'PUBLISHED',
        isReshareDisabledByAuthor: false,
      };
      if (c.link) payload['content'] = { article: { source: c.link } };
      const ver = cfg.linkedinVersion ?? DEFAULT_LINKEDIN_VERSION;
      return {
        type: 'http',
        method: 'POST',
        path: '/rest/posts',
        headers: {
          authorization: `Bearer ${token}`,
          'x-restli-protocol-version': '2.0.0',
          'linkedin-version': ver,
          'content-type': 'application/json',
        },
        body: JSON.stringify(payload),
      };
    }
    case 'youtube': {
      if (c.title.length > LIMITS.youtubeTitle) throw new Error(`youtube: tytul przekroczyl ${LIMITS.youtubeTitle} znakow`);
      if (c.body.length > LIMITS.youtubeDescription) throw new Error(`youtube: opisu przekroczyl ${LIMITS.youtubeDescription} znakow`);
      const token = (await secrets.get(cfg.tokenSecret)).toString('utf8').trim();
      if (!token) throw new Error('youtube: brak tokenu');
      // Metadata insert; realna wysylka wymaga uploadu mediów na /upload/youtube/v3/videos (patrz docs).
      // Domyslnie private - nawet execute nie publikuje publicznie bez dalszej decyzji czlowieka.
      const payload: Record<string, unknown> = {
        snippet: { title: c.title, description: c.body },
        status: { privacyStatus: c.privacy ?? DEFAULT_YOUTUBE_PRIVACY },
      };
      if (c.link) payload['snippet'] = { ...(payload['snippet'] as Record<string, unknown>), tags: [c.link] };
      return {
        type: 'http',
        method: 'POST',
        path: '/youtube/v3/videos?part=snippet,status',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(payload),
      };
    }
    case 'email': {
      if (!c.to) throw new Error('email: brak adresu odbiorcy (to)');
      if (!c.title) throw new Error('email: brak tematu (title)');
      return { type: 'smtp', to: c.to, from: c.from ?? cfg.defaultFrom ?? 'noreply@example.invalid', subject: c.title, text: c.body };
    }
  }
}

/** Parsuje odpowiedz dostawcy na ref + url. */
function parse(cfg: ChannelConfig, c: PublishContent, res: HttpResponse): { ref: string; url: string | null } {
  const lower: Record<string, string> = {};
  for (const [k, v] of Object.entries(res.headers)) lower[k.toLowerCase()] = v;
  try {
    const data = res.body ? (JSON.parse(res.body) as Record<string, unknown>) : {};
    switch (cfg.kind) {
      case 'wordpress': {
        const id = data['id'];
        const link = typeof data['link'] === 'string' ? data['link'] : null;
        return { ref: typeof id === 'number' ? `wp-post-${id}` : 'wp-post', url: link };
      }
      case 'facebook': {
        const id = typeof data['id'] === 'string' ? data['id'] : 'unknown';
        return { ref: `fb-post-${id}`, url: `https://www.facebook.com/${cfg.pageId}/posts/${id}` };
      }
      case 'linkedin': {
        // 201: identyfikator w naglowku x-restli-id (urn:li:share:{id} lub urn:li:ugcPost:{id}).
        const urn = lower['x-restli-id'] ?? '';
        const ref = urn || 'li-post';
        const isUrn = ref.startsWith('urn:li:share:') || ref.startsWith('urn:li:ugcPost:');
        const url = isUrn ? `https://www.linkedin.com/feed/update/${ref}/` : null;
        return { ref, url };
      }
      case 'youtube': {
        const id = typeof data['id'] === 'string' ? data['id'] : 'unknown';
        return { ref: `yt-video-${id}`, url: `https://www.youtube.com/watch?v=${id}` };
      }
      default:
        return { ref: 'unknown', url: null };
    }
  } catch {
    // Niegodna odpowiedz (np. czysty tekst) - lepszemy ref, url null.
    return { ref: 'unknown', url: null };
  }
}

/** Konektor `out`, domyslnie tryb draft: publikacja do wordpress/facebook/linkedin/youtube/email. Niezweryfikowany na zywo. */
export class PublishConnector implements Connector, PublishPort {
  readonly name = 'publish';
  readonly direction = 'out' as const;
  readonly mode: ConnectorMode;
  readonly drafts = new Map<string, Built>();
  private seq = 0;
  private readonly idem: IdempotencyStore;

  constructor(private readonly o: PublishOptions) {
    this.mode = o.mode ?? 'draft';
    assertMode(this.direction, this.mode, o.gates);
    this.idem = o.idempotency ?? new InMemoryIdempotencyStore();
  }

  async publish(content: PublishContent): Promise<PublishReceipt> {
    const p = ContentSchema.safeParse(content);
    if (!p.success) throw new Error(`publish: niepoprawna tresc (${p.error.issues[0]?.message ?? 'walidacja'})`);
    const cfg = this.o.channels[content.channel];
    if (!cfg) throw new Error(`publish: brak konfiguracji kanalu ${content.channel}`);

    const key = idempotencyKeyOf(content);
    const built = await build(cfg, content, this.o.secrets);

    // Tryb draft: budujemy zadanie i zapisujemy je, NIE wysylamy do sieci.
    if (this.mode !== 'execute') {
      const reused = this.drafts.has(key);
      this.drafts.set(key, built);
      return { channel: content.channel, ref: `draft-${shortHash(key)}`, url: null, status: 'drafted', reused };
    }

    // Tryb execute (tylko z gate): idempotencja gwarantuje jeden skutek.
    const known = await this.idem.get(key);
    if (known) return { ...known, reused: true };

    if (cfg.kind === 'email' && built.type === 'smtp') {
      const { messageId } = await cfg.smtp.deliver({ to: built.to, from: built.from, subject: built.subject, text: built.text });
      const receipt: PublishReceipt = { channel: content.channel, ref: `email-${messageId}`, url: null, status: 'published', reused: false };
      await this.idem.set(key, receipt);
      return receipt;
    }

    if (built.type !== 'http' || cfg.kind === 'email') throw new Error('publish: kanal i tresc nie sa spójne (http/smtp)');
    const res = await this.call(cfg.transport, {
      method: built.method,
      path: built.path,
      headers: built.headers,
      ...(built.body ? { body: built.body } : {}),
    }, 'publikacja');
    const { ref, url } = parse(cfg, content, res);
    const receipt: PublishReceipt = { channel: content.channel, ref, url, status: 'published', reused: false };
    await this.idem.set(key, receipt);
    return receipt;
  }

  private fail(status: number, headers: Record<string, string>, what: string): ConnectorApiError {
    const cid = this.o.correlationId?.() ?? `publish-${++this.seq}`;
    return new ConnectorApiError(mapHttpError('publish', status, headers, cid, what));
  }

  /**
   * Zapis (POST) powtarzany wylacznie przy 429 (zadanie odrzucone, brak skutku). 5xx/4xx - brak powtórzenia,
   * bo bez serwerowej idempotencji powtórzenie mogloby zdublowac publikacje.
   */
  private async call(transport: HttpTransport, req: HttpRequest, what: string): Promise<HttpResponse> {
    const once = async (): Promise<HttpResponse> => {
      const res = await transport.request(req);
      if (res.status >= 200 && res.status < 300) return res;
      const err = this.fail(res.status, lower(res.headers), what);
      // Powtarzamy wylacznie 429 (zadanie odrzucone, brak skutku); 4xx/5xx -> bez powtorzenia.
      if (err.actionable.code === 'RATE_LIMITED') throw err;
      throw new NoRetry(err);
    };
    try {
      return await withRetry(once, { ...(this.o.retry ?? { maxAttempts: 3, baseMs: 200 }), idempotent: true, ...(this.o.sleep ? { sleep: this.o.sleep } : {}) });
    } catch (e) {
      if (e instanceof NoRetry) throw e.inner;
      throw e;
    }
  }
}

function lower(h: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(h).map(([k, v]) => [k.toLowerCase(), v]));
}

/** Atrapa: zawsze tryb draft, bez sieci. Do restry i trybu draft. */
export class FakePublishConnector implements Connector, PublishPort {
  readonly name = 'publish';
  readonly direction = 'out' as const;
  readonly mode = 'draft' as const;
  readonly drafts = new Map<string, PublishContent>();

  async publish(content: PublishContent): Promise<PublishReceipt> {
    const key = idempotencyKeyOf(content);
    const reused = this.drafts.has(key);
    this.drafts.set(key, content);
    return { channel: content.channel, ref: `draft-${shortHash(key)}`, url: null, status: 'drafted', reused };
  }
}

/** Fabryka: kanaly z FetchHttpTransport (timeout 20 s, redirect tylko w obrebie hosta). Email przez wstrzymany SmtpPort. */
export function createPublishConnector(opts: {
  wordpress?: { siteUrl: string; usernameSecret: string; appPasswordSecret: string };
  facebook?: { pageId: string; tokenSecret: string; graphVersion?: string };
  linkedin?: { authorUrn: string; tokenSecret: string; linkedinVersion?: string };
  youtube?: { tokenSecret: string };
  email?: { smtp: SmtpPort; defaultFrom?: string };
  secrets: SecretStore;
  mode?: ConnectorMode;
  gates?: ModeGates;
  idempotency?: IdempotencyStore;
  correlationId?: () => string;
  fetchImpl?: typeof fetch;
  retry?: { maxAttempts: number; baseMs: number };
}): PublishConnector {
  const fetchOpts = { timeoutMs: 20_000, ...(opts.fetchImpl ? { fetchImpl: opts.fetchImpl } : {}) };
  const channels: Partial<Record<PublishChannelKind, ChannelConfig>> = {};
  if (opts.wordpress) {
    channels['wordpress'] = { kind: 'wordpress', ...opts.wordpress, transport: new FetchHttpTransport(opts.wordpress.siteUrl, fetchOpts) };
  }
  if (opts.facebook) {
    channels['facebook'] = { kind: 'facebook', ...opts.facebook, transport: new FetchHttpTransport('https://graph.facebook.com', fetchOpts) };
  }
  if (opts.linkedin) {
    channels['linkedin'] = { kind: 'linkedin', ...opts.linkedin, transport: new FetchHttpTransport('https://api.linkedin.com', fetchOpts) };
  }
  if (opts.youtube) {
    channels['youtube'] = { kind: 'youtube', ...opts.youtube, transport: new FetchHttpTransport('https://www.googleapis.com', fetchOpts) };
  }
  if (opts.email) channels['email'] = { kind: 'email', smtp: opts.email.smtp, ...(opts.email.defaultFrom ? { defaultFrom: opts.email.defaultFrom } : {}) };
  return new PublishConnector({
    channels,
    secrets: opts.secrets,
    ...(opts.mode ? { mode: opts.mode } : {}),
    ...(opts.gates ? { gates: opts.gates } : {}),
    ...(opts.idempotency ? { idempotency: opts.idempotency } : {}),
    ...(opts.correlationId ? { correlationId: opts.correlationId } : {}),
    ...(opts.retry ? { retry: opts.retry } : {}),
  });
}
