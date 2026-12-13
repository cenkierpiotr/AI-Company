import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'email-out',
  direction: 'out',
  flag: 'ACOS_EMAIL_OUT_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'collections'],
  apiVersion: 'SMTP (RFC 5321)',
  docs: 'docs/connectors/email-out.md',
};
