// OIC-T10: mapowanie bledow dostawcy na status domenowy (kod techniczny pasujacy do reason_code w audycie).
export type DomainFailure =
  | 'provider_rate_limited'
  | 'provider_timeout'
  | 'provider_unavailable'
  | 'provider_invalid_recipient'
  | 'provider_unauthorized'
  | 'provider_rejected'
  | 'provider_unknown_error';

// Blad surowy z dostawcy (lub z nagrania): tylko kod techniczny, bez tresci i PII.
export interface ProviderError {
  code: string;
}

const MAP: ReadonlyArray<readonly [RegExp, DomainFailure]> = [
  [/^(rate_limit|rate_limited|429)$/, 'provider_rate_limited'],
  [/^(timeout|etimedout|504)$/, 'provider_timeout'],
  [/^(unavailable|5\d\d|econnreset|econnrefused)$/, 'provider_unavailable'],
  [/^(bad_recipient|invalid_recipient|invalid_number)$/, 'provider_invalid_recipient'],
  [/^(auth|unauthorized|forbidden|401|403)$/, 'provider_unauthorized'],
  [/^(rejected|blocked_content|spam|400|422)$/, 'provider_rejected'],
];

export function mapProviderError(err: ProviderError): DomainFailure {
  const code = err.code.trim().toLowerCase();
  for (const [re, status] of MAP) if (re.test(code)) return status;
  return 'provider_unknown_error';
}
