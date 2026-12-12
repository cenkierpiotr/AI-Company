import { z } from 'zod';

// Ustawienia kanału zgłoszeń nieprawidłowości (whistleblowing, M1-T15) z instance_settings.
// whistle_access_role: rola, której konta mogą czytać zgłoszenia; wskazuje ją admin.
// Wartość musi być rolą nadzwyczajną (compliance albo admin), nigdy viewer/approver.

/** Role uprawnione do odbioru zgłoszeń; admin może wskazać dowolną z nich w ustawieniach. */
export const WHISTLE_ROLES = ['compliance', 'admin'] as const;
export type WhistleRole = (typeof WHISTLE_ROLES)[number];

/** Termin potwierdzenia przyjęcia zgłoszenia (dni kalendarzowe), zgodnie z dyrektywą 2025/2670. */
export const ACK_DAYS_DEFAULT = 7;

export const WhistleSettingsSchema = z.strictObject({
  access_role: z.enum(WHISTLE_ROLES),
  ack_days: z.number().int().min(1).max(30),
});
export type WhistleSettings = z.infer<typeof WhistleSettingsSchema>;

/** Bezpieczne wartości ustawień (compliance, 7 dni); używane przy braku wpisu w bazie. */
export const DEFAULT_SETTINGS: WhistleSettings = { access_role: 'compliance', ack_days: ACK_DAYS_DEFAULT };

/**
 * Parsuje wartości instance_settings.whistle_access_role i whistle_ack_days.
 * Brak wpisu daje wartości domyślne (kanał działa także bez wpisów w bazie),
 * ale jawnie nieprawidłowa wartość rzuca zamiast po cichu wracać do defaultów.
 */
export function parseWhistleSettings(value: unknown): WhistleSettings {
  if (value === undefined || value === null) return { ...DEFAULT_SETTINGS };
  return WhistleSettingsSchema.parse(value);
}
