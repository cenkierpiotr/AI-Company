import type { ConnectorManifest } from '@acos/connector-sdk';

/**
 * Wersje API dostawcow platnosci online w Polsce.
 * Przelewy24: REST v1 (https://developers.przelewy24.pl/).
 * PayU: REST v2_1 (https://developers.payu.com/europe/docs/).
 * Zapis w jednym lancuchu, poniewaz manifest konektora ma jedne pole `apiVersion`.
 */
export const API_VERSION = 'przelewy24:v1;payu:v2_1';

/** Wersja Przelewy24 w sluszce sciezki (REST v1). */
export const P24_API = 'v1';

/** Wersja PayU w sluszce sciezki (REST v2_1). */
export const PAYU_API = 'v2_1';

/** Baza sciezek Przelewy24 (REST v1). Host ustawia transport (sandbox vs produkcja). */
export const P24_BASE_PATH = `/api/${P24_API}`;

/** Baza sciezek PayU (REST v2_1). */
export const PAYU_BASE_PATH = `/api/${PAYU_API}`;

export const connectorManifest: ConnectorManifest = {
  key: 'payments-pl',
  direction: 'out',
  flag: 'ACOS_PAYMENTS_PL_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'collections'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/payments-pl.md',
};
