import type { ConnectorManifest } from '@acos/connector-sdk';
import { TELEGRAM_API_VERSION } from './telegram.js';
import { WHATSAPP_API_VERSION } from './whatsapp.js';

export const messengersManifest: ConnectorManifest = {
  key: 'messengers',
  direction: 'out',
  flag: 'ACOS_MESSENGERS_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['order-to-cash', 'collections'],
  apiVersion: `whatsapp: ${WHATSAPP_API_VERSION}; telegram: ${TELEGRAM_API_VERSION}`,
  docs: 'docs/connectors/messengers.md',
};
