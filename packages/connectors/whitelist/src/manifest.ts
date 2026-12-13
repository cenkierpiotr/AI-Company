import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'whitelist',
  direction: 'in',
  flag: 'ACOS_WHITELIST_ENABLED',
  modes: ['draft', 'read'],
  processes: ['p2p', 'collections', 'company-profile'],
  apiVersion: 'wl-api v1 (/api/check, /api/search)',
  docs: 'docs/connectors/whitelist.md',
};
