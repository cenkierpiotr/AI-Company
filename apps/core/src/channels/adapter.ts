// OIC-T08: kontrakt adaptera kanalu. Nowy kanal = nowa implementacja + rejestracja, bez zmian w rdzeniu.
export type ChannelKind = 'email' | 'sms' | 'chat' | 'voice' | 'webhook' | 'social' | 'other';

export const CHANNEL_CODE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

// Wiadomosc wejsciowa: odbiorca jako referencja (pii_vault), tresc nieprzezroczysta dla rdzenia.
export interface ChannelMessage {
  recipientRef: string;
  body: unknown;
  meta?: ChannelMessageMeta;
}

// OIC-T09: metadane dla bramek zgodnosci (bez tresci i PII; domena odbiorcy nie jest danymi osoby).
export interface ChannelMessageMeta {
  // Wiadomosc ma jawne oznaczenie nadawcy AI (art. 50 AI Act); brak = blokada.
  aiLabeled?: boolean;
  // Strefa IANA odbiorcy, wymagana dla kanalow z oknem godzin kontaktu.
  recipientTz?: string;
  // Domena adresata (kanal e-mail), sprawdzana anty-BEC.
  recipientDomain?: string;
  // Wiadomosc zmienia dane platnicze (np. nowy rachunek); wymaga potwierdzenia.
  paymentDetailsChange?: boolean;
  paymentChangeConfirmationId?: string;
}

export type ValidationResult = { ok: true } | { ok: false; reasonCode: string };

// Efekt przygotowania: to jest "draft"; nic nie opuszcza systemu.
export interface PreparedMessage {
  channel: string;
  recipientRef: string;
  payload: unknown;
  meta?: ChannelMessageMeta;
}

export type SendOutcome = { ok: true; externalRef: string } | { ok: false; reasonCode: string };

export type DeliveryState = 'queued' | 'delivered' | 'failed' | 'unknown';

export interface ChannelAdapter {
  readonly code: string;
  readonly kind: ChannelKind;
  validate(msg: ChannelMessage): ValidationResult;
  prepare(msg: ChannelMessage): Promise<PreparedMessage>;
  send(prepared: PreparedMessage): Promise<SendOutcome>;
  status(externalRef: string): Promise<DeliveryState>;
  cancel(externalRef: string): Promise<boolean>;
}
