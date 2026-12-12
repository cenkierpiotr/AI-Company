import { createError, type ActionableError } from '@acos/contracts';
import { isValidNip } from '@acos/guardrails';
import type { CanonicalInvoice } from './canonical.js';

export type Validation =
  | { ok: true }
  | { ok: false; error: ActionableError; /** true: pozycja "Wymaga uwagi" w inboxie; false: czytelny odrzut bez pozycji. */ attention: boolean };

/** Walidacja kanonicznej faktury (M3-T02): PLN, suma kontrolna NIP, netto+VAT=brutto, korekta ze wskazaniem. */
export function validateInvoice(inv: CanonicalInvoice, correlationId: string): Validation {
  if (inv.currency !== 'PLN') {
    return {
      ok: false,
      attention: false,
      error: createError({
        code: 'INVOICE_CURRENCY_UNSUPPORTED',
        message: `Waluta ${inv.currency} nie jest obsługiwana, system przyjmuje wyłącznie PLN.`,
        correlation_id: correlationId,
        field_errors: [{ field: 'currency', message: `oczekiwano PLN, otrzymano ${inv.currency}` }],
      }),
    };
  }
  const errs: { field: string; message: string }[] = [];
  if (inv.nip !== null && !isValidNip(inv.nip)) errs.push({ field: 'nip', message: 'niepoprawna suma kontrolna NIP' });
  if (!Number.isSafeInteger(inv.grossMinor)) errs.push({ field: 'gross_minor', message: 'kwota brutto musi być liczbą całkowitą groszy' });
  if (inv.kind !== 'correction' && inv.grossMinor < 0) errs.push({ field: 'gross_minor', message: 'kwota ujemna dozwolona tylko dla korekty' });
  if (inv.netMinor !== null && inv.vatMinor !== null && inv.netMinor + inv.vatMinor !== inv.grossMinor) {
    errs.push({ field: 'gross_minor', message: 'netto + VAT różni się od brutto' });
  }
  if (inv.kind === 'correction' && !inv.correction) {
    errs.push({ field: 'correction', message: 'korekta musi wskazywać fakturę korygowaną' });
  }
  if (errs.length === 0) return { ok: true };
  return {
    ok: false,
    attention: true,
    error: createError({
      code: 'INVOICE_INVALID',
      message: 'Faktura nie przeszła walidacji i wymaga uwagi człowieka.',
      correlation_id: correlationId,
      field_errors: errs,
    }),
  };
}
