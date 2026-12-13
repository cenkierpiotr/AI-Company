import type { ConnectorManifest } from '@acos/connector-sdk';

export const smsGatewayManifest: ConnectorManifest = {
  key: 'sms-gateway',
  direction: 'out',
  flag: 'ACOS_SMS_GATEWAY_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'collections'],
  apiVersion: 'smsapi: sms.do; twilio: 2010-04-01',
  docs: 'docs/connectors/sms-gateway.md',
};
