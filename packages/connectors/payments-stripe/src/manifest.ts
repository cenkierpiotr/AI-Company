import type { ConnectorManifest } from '@acos/connector-sdk';

/** Wersja API Stripe przypieta w naglowku Stripe-Version (https://docs.stripe.com/api/versioning). */
export const API_VERSION = '2026-11-18.endive';

export const connectorManifest: ConnectorManifest = {
  key: 'payments-stripe',
  direction: 'out',
  flag: 'ACOS_PAYMENTS_STRIPE_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'collections'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/payments-stripe.md',
};
