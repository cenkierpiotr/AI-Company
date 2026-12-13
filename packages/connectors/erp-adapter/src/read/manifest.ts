// Lokalny, strukturalnie zgodny z ConnectorManifest z @acos/connector-sdk (pakiet erp-adapter nie zalezy od SDK; Z1 moze zamienic na import typu).
export interface ErpReadManifest {
  key: string;
  direction: 'in' | 'out' | 'both';
  flag: string;
  modes: ('read' | 'draft' | 'execute')[];
  processes: string[];
  apiVersion: string;
  docs: string;
}

export const connectorManifest: ErpReadManifest = {
  key: 'erp-read',
  direction: 'in',
  flag: 'ACOS_ERP_READ_ENABLED',
  modes: ['read'],
  processes: ['order-to-cash', 'collections', 'accounting-close', 'p2p'],
  apiVersion: 'fakturownia 2026-12-12; wfirma api2 2026-12-12; infakt v3; ifirma niedostepne',
  docs: 'docs/connectors/erp-read.md',
};

/** Flaga wlaczona wylacznie wartoscia "1". */
export function isErpReadEnabled(env: Record<string, string | undefined>): boolean {
  return env[connectorManifest.flag] === '1';
}
