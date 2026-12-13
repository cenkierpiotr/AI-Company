import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'carrier-inpost',
  direction: 'out',
  flag: 'ACOS_CARRIER_INPOST_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['logistics-fulfilment'],
  apiVersion: 'v1',
  docs: 'docs/connectors/carrier-inpost.md',
};
