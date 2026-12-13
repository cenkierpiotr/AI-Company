import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'shop-oss',
  direction: 'both',
  flag: 'ACOS_SHOP_OSS_ENABLED',
  modes: ['read', 'draft', 'execute'],
  processes: ['order-to-cash', 'logistics-fulfilment'],
  apiVersion: 'woocommerce wc/v3; prestashop webservice 1.7-9.x',
  docs: 'docs/connectors/shop-oss.md',
};
