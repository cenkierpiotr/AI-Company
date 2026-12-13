import type { ConnectorManifest } from '@acos/connector-sdk';
import { AUTENTI_API_VERSION } from './autenti.js';

export const connectorManifest: ConnectorManifest = {
  key: 'esign',
  direction: 'out',
  flag: 'ACOS_ESIGN_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['legal-contract', 'board-resolution', 'hr-recruitment'],
  apiVersion: AUTENTI_API_VERSION,
  docs: 'docs/connectors/esign.md',
};
