import type { PushSender, PushSubscriptionRow } from './push.js';

/** Minimalny kontrakt klienta Web Push (zgodny z biblioteka `web-push`): wstrzykiwany, wiec rdzen nie zalezy od niej. */
export interface WebPushClient {
  setVapidDetails(subject: string, publicKey: string, privateKey: string): void;
  sendNotification(
    sub: { endpoint: string; keys: { p256dh: string; auth: string } },
    payload: string,
    options?: { TTL?: number },
  ): Promise<unknown>;
}

export interface VapidConfig {
  subject: string;
  publicKey: string;
  privateKey: string;
  ttlSeconds?: number;
}

/** Wysylka VAPID. Klucze pochodza z SecretStore (przekazywane przez wiring), nigdy z repo. */
export class VapidPushSender implements PushSender {
  constructor(
    private readonly client: WebPushClient,
    private readonly cfg: VapidConfig,
  ) {
    if (!cfg.publicKey || !cfg.privateKey) throw new Error('brak kluczy VAPID');
    client.setVapidDetails(cfg.subject, cfg.publicKey, cfg.privateKey);
  }

  async send(sub: PushSubscriptionRow, body: string): Promise<'ok' | 'gone'> {
    try {
      await this.client.sendNotification({ endpoint: sub.endpoint, keys: sub.keys }, body, { TTL: this.cfg.ttlSeconds ?? 600 });
      return 'ok';
    } catch (e) {
      const status = (e as { statusCode?: unknown }).statusCode;
      if (status === 404 || status === 410) return 'gone';
      throw e;
    }
  }
}
