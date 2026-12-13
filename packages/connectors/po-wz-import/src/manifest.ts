import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'po-wz-import',
  direction: 'in',
  flag: 'ACOS_PO_WZ_IMPORT_ENABLED',
  modes: ['read'],
  processes: ['purchase-to-order', 'p2p'],
  apiVersion: 'import plikow CSV/XLSX PO/WZ',
  docs: 'docs/connectors/po-wz-import.md',
};
