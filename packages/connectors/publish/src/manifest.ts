import type { ConnectorManifest } from '@acos/connector-sdk';

export const API_VERSION = 'wordpress wp/v2 | Facebook Graph v23.0 | LinkedIn 202611 | YouTube v3 | SMTP' as const;

/**
 * Manifest konektora publikacji wychodzącej (K26). Tryb domyślny: draft.
 * Flaga ACOS_PUBLISH_ENABLED steruje użyciem (isConnectorEnabled). Tryb execute
 * tylko przez assertMode + bramkę executeAllowed (akceptacja człowieka).
 * Zbudowany wg dokumentacji, niezweryfikowany na żywo.
 */
export const connectorManifest: ConnectorManifest = {
  key: 'publish',
  direction: 'out',
  flag: 'ACOS_PUBLISH_ENABLED',
  modes: ['draft', 'execute'],
  processes: ['marketing-campaign', 'press-release', 'knowledge-publish', 'policies-publish'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/publish.md',
};
