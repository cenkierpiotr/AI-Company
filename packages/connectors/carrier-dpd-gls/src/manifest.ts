import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'carrier-dpd-gls',
  direction: 'out',
  flag: 'ACOS_CARRIER_DPDGLS_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['logistics-fulfilment'],
  apiVersion: 'dpd:generatePackagesNumbersV9;gls-shipit:5.2.5',
  docs: 'docs/connectors/carrier-dpd-gls.md',
};
