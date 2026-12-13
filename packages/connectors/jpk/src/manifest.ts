import type { ConnectorManifest } from '@acos/connector-sdk';

export const API_VERSION = 'JPK Specyfikacja interfejsow v4.0 (REST), JPK_V7M(3)';

export const connectorManifest: ConnectorManifest = {
  key: 'jpk',
  direction: 'out',
  flag: 'ACOS_JPK_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['authority-filing'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/jpk.md',
};
