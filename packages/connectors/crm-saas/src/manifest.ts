import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'crm-saas',
  direction: 'both',
  flag: 'ACOS_CRM_SAAS_ENABLED',
  modes: ['draft', 'read', 'execute'],
  processes: ['sales-lead', 'crm-data-hygiene', 'support-ticket', 'itsm-change'],
  apiVersion: 'hubspot:crm-v3; pipedrive:v2',
  docs: 'docs/connectors/crm-saas.md',
};
