import type { ConnectorManifest } from '@acos/connector-sdk';
import { BERLIN_GROUP_API_VERSION } from './berlin-group.js';
import { POLISH_API_VERSION } from './polish-api.js';

export const connectorManifest: ConnectorManifest = {
  key: 'bank-exec',
  direction: 'out',
  flag: 'ACOS_BANK_EXEC_ENABLED',
  modes: ['execute'],
  processes: ['p2p', 'payroll-monthly'],
  apiVersion: `berlin-group ${BERLIN_GROUP_API_VERSION}; polishapi ${POLISH_API_VERSION}`,
  docs: 'docs/connectors/bank-exec.md',
};
