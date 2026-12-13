import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'carrier',
  direction: 'out',
  flag: 'ACOS_CARRIER_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['logistics-fulfilment', 'order-to-cash'],
  apiVersion: 'port CarrierPort (kontrakt wspolny dla przewoznikow)',
  docs: 'docs/connectors/carrier.md',
};
