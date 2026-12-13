import type { ConnectorManifest } from '@acos/connector-sdk';
import { OPTIMA_API_VERSION } from './optima.js';
import { ODOO_API_VERSION } from './odoo.js';

export const connectorManifest: ConnectorManifest = {
  key: 'erp-extra',
  direction: 'out',
  flag: 'ACOS_ERP_EXTRA_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'service-billing-invoice-draft'],
  apiVersion: `odoo ${ODOO_API_VERSION}; optima ${OPTIMA_API_VERSION}`,
  docs: 'docs/connectors/erp-extra.md',
};
