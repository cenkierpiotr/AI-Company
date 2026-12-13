import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'vies',
  direction: 'in',
  flag: 'ACOS_VIES_ENABLED',
  modes: ['draft', 'read'],
  processes: ['p2p', 'order-to-cash', 'company-profile'],
  apiVersion: 'VIES REST (bez numeru wersji; zob. docs)',
  docs: 'docs/connectors/vies.md',
};
