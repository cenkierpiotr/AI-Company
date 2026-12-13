import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'carrier-dhl-ups',
  direction: 'out',
  flag: 'ACOS_CARRIER_DHLUPS_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['logistics-fulfilment'],
  apiVersion: `dhl:v1;ups:v1`,
  docs: 'docs/connectors/carrier-dhl-ups.md',
};
