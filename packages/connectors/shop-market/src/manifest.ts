import type { ConnectorManifest } from '@acos/connector-sdk';

export const connectorManifest: ConnectorManifest = {
  key: 'shop-market',
  direction: 'both',
  flag: 'ACOS_SHOP_MARKET_ENABLED',
  modes: ['read', 'draft', 'execute'],
  processes: ['order-to-cash', 'logistics-fulfilment'],
  apiVersion: 'allegro application/vnd.allegro.public.v1+json; shopify admin-rest 2026-01 (kwartalne)',
  docs: 'docs/connectors/shop-market.md',
};
