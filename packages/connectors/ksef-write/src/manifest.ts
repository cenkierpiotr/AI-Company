import type { ConnectorManifest } from '@acos/connector-sdk';
import { KSEF_WRITE_API_VERSION } from './http-transport.js';

export const connectorManifest: ConnectorManifest = {
  key: 'ksef-write',
  direction: 'out',
  flag: 'ACOS_KSEF_WRITE_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash'],
  apiVersion: KSEF_WRITE_API_VERSION,
  docs: 'docs/connectors/ksef-write.md',
};
