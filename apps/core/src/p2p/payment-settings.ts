export interface PaymentSettings {
  /** Prog (grosze brutto), powyzej ktorego rachunek musi byc na Bialej Liscie. */
  whitelistThresholdMinor: number;
}

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = { whitelistThresholdMinor: 1_500_000 };

export function parsePaymentSettings(raw: unknown): PaymentSettings {
  const v = (raw as { whitelist_threshold_minor?: unknown } | null)?.whitelist_threshold_minor;
  if (typeof v === 'number' && Number.isInteger(v) && v > 0) return { whitelistThresholdMinor: v };
  return DEFAULT_PAYMENT_SETTINGS;
}
