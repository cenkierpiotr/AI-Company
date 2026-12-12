import { z } from 'zod';
import { CHANNEL_CODE } from '../channels/adapter.js';

// OIC-T12: zrodlo prawdy o dozwolonych kanalach kontaktu = rejestr kanalow (T08). ChannelRegistry spelnia ten interfejs.
export interface ChannelCatalog {
  has(code: string): boolean;
}

export const MAX_CONTACT_CHANNELS = 16;

// Schematy zod walidujace kody wzgledem katalogu (sprawdzenie w chwili zapisu, wiec nowy kanal w rejestrze dziala bez zmian w kodzie).
export function channelSchemas(catalog: ChannelCatalog) {
  const Channel = z
    .string()
    .regex(CHANNEL_CODE, 'niepoprawny kod kanalu')
    .refine((c) => catalog.has(c), { message: 'nieznany kanal (brak w rejestrze kanalow)' });
  const Channels = z
    .array(Channel)
    .max(MAX_CONTACT_CHANNELS)
    .refine((a) => new Set(a).size === a.length, { message: 'kanaly nie moga sie powtarzac' });
  return { Channel, Channels };
}
