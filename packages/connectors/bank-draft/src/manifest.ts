import type { ConnectorManifest } from '@acos/connector-sdk';
import { PAIN001_VERSION } from './pain001.js';

/** Brak HTTP, test 429 nie dotyczy. (generuje tylko plik pain.001 (szkic), bez wywolan sieciowych). */
export const connectorManifest: ConnectorManifest = {
  key: 'bank-draft',
  direction: 'out',
  flag: 'ACOS_BANK_DRAFT_ENABLED',
  modes: ['draft'],
  processes: ['p2p', 'payroll-monthly'],
  apiVersion: PAIN001_VERSION,
  docs: 'docs/connectors/bank-exec.md',
};
