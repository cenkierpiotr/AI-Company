import { AI_GENERATED_HEADER } from '../templates/ai-label.js';

export interface OutboundMailParts {
  to: string | undefined;
  subject: string;
  senderName: string | undefined;
  text: string;
  /** Obecne tylko gdy payload ma niepusty body_html (applyBrandTemplates); inaczej wiadomosc jest czysto tekstowa. */
  html: string | undefined;
  headers: Record<string, string>;
}

const str = (v: unknown): string | undefined => (typeof v === 'string' && v.length > 0 ? v : undefined);

/**
 * Sklada czesci wiadomosci wychodzacej z payloadu po etykietowaniu. Czyta body_html, gdy jest;
 * body (tekst ze stopka AI) zawsze zostaje jako alternatywa text/plain i fallback.
 */
export function buildOutboundMail(payload: Record<string, unknown>): OutboundMailParts {
  const html = str(payload['body_html']);
  const text = str(payload['body']) ?? '';
  const headers: Record<string, string> = {};
  const ai = payload[AI_GENERATED_HEADER];
  if (ai !== undefined) headers[AI_GENERATED_HEADER] = String(ai);
  return {
    to: str(payload['to']),
    subject: str(payload['subject']) ?? '',
    senderName: str(payload['sender_name']),
    text,
    html,
    headers,
  };
}

export interface MailTransport {
  send(m: OutboundMailParts): Promise<void>;
}

/** Wysylka przez wstrzykiwany transport; brak adresata to blad (nie wysylamy "w prozni"). */
export class MailSender {
  constructor(private readonly transport: MailTransport) {}
  async send(payload: Record<string, unknown>): Promise<OutboundMailParts> {
    const parts = buildOutboundMail(payload);
    if (!parts.to) throw new Error('mail: brak adresata (to)');
    await this.transport.send(parts);
    return parts;
  }
}
