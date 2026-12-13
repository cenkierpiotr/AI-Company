import type { ConnectorManifest } from '@acos/connector-sdk';

/** Wersje API dostawcow przypiete w sciezkach zadan (Google /calendar/v3, Graph /v1.0, CalDAV RFC 4791). */
export const API_VERSION = 'google=v3; graph=v1.0; caldav=RFC4791';

export const connectorManifest: ConnectorManifest = {
  key: 'calendar',
  direction: 'both',
  flag: 'ACOS_CALENDAR_ENABLED',
  modes: ['read', 'draft', 'execute'],
  processes: ['investor-relations'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/calendar.md',
};
