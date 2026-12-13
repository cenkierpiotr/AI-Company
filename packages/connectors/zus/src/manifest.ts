// Lokalny typ zgodny z sygnatura ConnectorManifest z Z0 (packages/connectors/sdk/src/manifest.ts); po scaleniu Z0
// Z1 zamienia go na import z SDK.
import { API_VERSION } from './kedu.js';

export interface ZusConnectorManifest {
  key: string;
  direction: 'in' | 'out' | 'both';
  flag: string;
  modes: ('read' | 'draft' | 'execute')[];
  processes: string[];
  apiVersion: string;
  docs: string;
}

export const connectorManifest: ZusConnectorManifest = {
  key: 'zus',
  direction: 'out',
  flag: 'ACOS_ZUS_ENABLED',
  modes: ['draft'],
  processes: ['payroll-monthly', 'authority-filing'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/zus.md',
};
