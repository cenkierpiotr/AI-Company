import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'saas',
  direction: 'out',
  flag: 'ACOS_SAAS_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['support-ticket', 'sales-lead'],
  apiVersion: 'port SaasPort (adaptery SaaS)',
  docs: 'docs/connectors/saas.md',
};
