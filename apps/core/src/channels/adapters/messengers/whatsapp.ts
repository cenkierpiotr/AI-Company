import { type DeliveryState } from '../../adapter.js';
import { RealMessengerAdapter, bodyText, type MessengerDeps, postOnce } from './common.js';

// K21: WhatsApp Cloud API. Dokumentacja:
// https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages (odczyt 2026-12-12)
export const WHATSAPP_API_VERSION = 'v27.0';
export const WHATSAPP_DOCS_URL = 'https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages';
/** Okno obslugi klienta: 24 h od ostatniej wiadomosci przychodzacej; poza nim tylko szablony. */
export const WHATSAPP_WINDOW_MS = 24 * 60 * 60 * 1000;
export const WHATSAPP_MAX_TEXT = 4096;

export interface WhatsAppTemplate {
  name: string;
  language: string;
  components?: unknown[];
}

/** Ostatnia wiadomosc przychodzaca per odbiorca (okno 24 h). Domyslnie pamiec; Z1 podaje wersje trwala. */
export interface ConversationWindowStore {
  lastInbound(recipientRef: string): Promise<Date | undefined>;
  recordInbound(recipientRef: string, at: Date): Promise<void>;
}
export class InMemoryConversationWindow implements ConversationWindowStore {
  private readonly m = new Map<string, Date>();
  async lastInbound(r: string): Promise<Date | undefined> {
    return this.m.get(r);
  }
  async recordInbound(r: string, at: Date): Promise<void> {
    const cur = this.m.get(r);
    if (!cur || cur < at) this.m.set(r, at);
  }
}

export interface WhatsAppOptions extends MessengerDeps {
  /** Identyfikator numeru telefonu firmy (WhatsApp Business Phone Number ID). */
  phoneNumberId: string;
  /** Sekret z tokenem dostepu; domyslnie messengers:whatsapp:token. */
  tokenSecret?: string;
  windows?: ConversationWindowStore;
  now?: () => Date;
}

type WaBody = { template: WhatsAppTemplate } | { text: string };

function asBody(body: unknown): WaBody | null {
  if (typeof body === 'object' && body !== null && 'template' in body) {
    const t = (body as { template?: Partial<WhatsAppTemplate> }).template;
    if (t && typeof t.name === 'string' && /^[a-z0-9_]{1,512}$/.test(t.name) && typeof t.language === 'string' && t.language.length > 0) {
      return { template: { name: t.name, language: t.language, ...(Array.isArray(t.components) ? { components: t.components } : {}) } };
    }
    return null;
  }
  const t = bodyText(body);
  return t !== null && t.length <= WHATSAPP_MAX_TEXT ? { text: t } : null;
}

// Kody bledow Cloud API: https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes (do potwierdzenia na koncie).
export function mapWhatsAppError(code: number | undefined): string | undefined {
  switch (code) {
    case 131047: // brak okna 24 h (re-engagement)
      return 'wa_window_closed';
    case 130429: case 131056: case 80007: case 4: case 613:
      return 'provider_rate_limited';
    case 190: case 10: case 200:
      return 'provider_unauthorized';
    case 131026: case 131030: case 1013:
      return 'provider_invalid_recipient';
    case 131049: // ograniczenie jakosci/ekosystemu Meta
    case 131051: case 132000: case 132001: case 132012: case 100:
      return 'provider_rejected';
    default:
      return undefined;
  }
}

export class WhatsAppAdapter extends RealMessengerAdapter {
  private readonly windows: ConversationWindowStore;
  private readonly now: () => Date;
  constructor(private readonly o: WhatsAppOptions) {
    super('whatsapp', o);
    this.windows = o.windows ?? new InMemoryConversationWindow();
    // eslint-disable-next-line no-restricted-syntax -- Zegar wstrzykiwany/tematy z kontraktu: wyjatek swiadomy
    this.now = o.now ?? (() => new Date());
  }

  protected checkBody(body: unknown): string | null {
    return asBody(body) ? null : 'wa_body_invalid';
  }

  /** Okno 24 h dla wolnego tekstu; szablon zawsze dozwolony (zgoda odbiorcy poza zakresem adaptera). */
  async isWindowOpen(recipientRef: string): Promise<boolean> {
    const at = await this.windows.lastInbound(recipientRef);
    return at !== undefined && this.now().getTime() - at.getTime() < WHATSAPP_WINDOW_MS;
  }

  recordInbound(recipientRef: string, at: Date): Promise<void> {
    return this.windows.recordInbound(recipientRef, at);
  }

  protected async dispatch(to: string, payload: unknown, key: string, recipientRef: string): Promise<{ ref: string; state: DeliveryState }> {
    const body = asBody(payload)!;
    if ('text' in body && !(await this.isWindowOpen(recipientRef))) {
      throw Object.assign(new Error('wa_window_closed'), { reasonCode: 'wa_window_closed' });
    }
    const token = (await this.o.secrets.get(this.o.tokenSecret ?? 'messengers:whatsapp:token')).toString('utf8');
    const common = { messaging_product: 'whatsapp', recipient_type: 'individual', to };
    const json = 'text' in body
      ? { ...common, type: 'text', text: { preview_url: false, body: body.text } }
      : { ...common, type: 'template', template: { name: body.template.name, language: { code: body.template.language }, ...(body.template.components ? { components: body.template.components } : {}) } };
    const res = (await postOnce(
      this.o,
      {
        method: 'POST',
        path: `/${WHATSAPP_API_VERSION}/${this.o.phoneNumberId}/messages`,
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(json),
      },
      'whatsapp', key,
      (_s, j) => {
        const c = (j as { error?: { code?: number } } | null)?.error?.code;
        const reasonCode = mapWhatsAppError(c);
        return reasonCode ? { reasonCode } : {};
      },
    )) as { messages?: { id?: string }[] } | null;
    const id = res?.messages?.[0]?.id;
    if (!id) throw Object.assign(new Error('wa_empty'), { reasonCode: 'provider_unknown_error' });
    return { ref: id, state: 'queued' };
  }
}

export function createWhatsAppAdapter(o: WhatsAppOptions): WhatsAppAdapter {
  return new WhatsAppAdapter(o);
}
