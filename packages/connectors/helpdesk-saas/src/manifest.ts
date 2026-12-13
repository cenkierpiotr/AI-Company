import type { ConnectorManifest } from '@acos/connector-sdk';

/**
 * Wersje API dostawcow przypiete w sciezkach zadan:
 * Zendesk /api/v2 ; Freshdesk /api/v2 ; Jira /rest/api/3 ; Teams Workflows (incoming webhook).
 */
export const API_VERSION = 'zendesk=v2; freshdesk=v2; jira=3; teams=workflows';

export const connectorManifest: ConnectorManifest = {
  key: 'helpdesk-saas',
  direction: 'both',
  flag: 'ACOS_HELPDESK_SAAS_ENABLED',
  modes: ['read', 'draft', 'execute'],
  processes: ['support-ticket', 'itsm-change', 'sales-lead', 'crm-data-hygiene'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/helpdesk-saas.md',
};
