import type { ConnectorManifest } from '@acos/connector-sdk';

export const API_VERSION = 'MT940 (SWIFT FIN) / camt.053.001.02-08 (ISO 20022) / Elixir-0';

/** Brak HTTP, test 429 nie dotyczy. (czyta pliki wyciagow, bez sieci). */
export const connectorManifest: ConnectorManifest = {
  key: 'bank-statements',
  direction: 'in',
  flag: 'ACOS_BANK_STATEMENTS_ENABLED',
  modes: ['read'],
  processes: ['order-to-cash', 'collections', 'accounting-close'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/bank-statements.md',
};
