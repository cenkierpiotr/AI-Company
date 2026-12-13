import type { ConnectorManifest } from '@acos/connector-sdk';

/** Brak HTTP, test 429 nie dotyczy. (protokol IMAP, nie HTTP). */
export const connectorManifest: ConnectorManifest = {
  key: 'imap-in',
  direction: 'in',
  flag: 'ACOS_IMAP_IN_ENABLED',
  modes: ['read'],
  processes: ['p2p', 'sales-lead', 'support-ticket'],
  apiVersion: 'IMAP4rev1/RFC3501',
  docs: 'docs/connectors/imap-in.md',
};
