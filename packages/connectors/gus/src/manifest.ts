import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'gus',
  direction: 'in',
  flag: 'ACOS_GUS_ENABLED',
  modes: ['draft', 'read'],
  processes: ['company-profile', 'sales-lead', 'p2p'],
  apiVersion: 'BIR1.2',
  docs: 'docs/connectors/gus.md',
};
