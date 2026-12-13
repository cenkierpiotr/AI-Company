import type { ConnectorManifest } from '@acos/connector-sdk';
import { API_VERSION } from './gate.js';

export const connectorManifest: ConnectorManifest = {
  key: 'edeklaracje',
  direction: 'out',
  flag: 'ACOS_EDEKLARACJE_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['authority-filing'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/edeklaracje.md',
};
