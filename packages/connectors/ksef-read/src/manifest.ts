import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'ksef-read',
  direction: 'in',
  flag: 'ACOS_KSEF_READ_ENABLED',
  modes: ['read'],
  processes: ['p2p'],
  apiVersion: 'KSeF API 2.0 (odczyt)',
  docs: 'docs/connectors/ksef-read.md',
};
