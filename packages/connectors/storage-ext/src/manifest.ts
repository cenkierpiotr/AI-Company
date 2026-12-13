import type { ConnectorManifest } from '@acos/connector-sdk';

/** Wersje API przypiete: S3 API (SigV4), SFTP RFC 4254, WebDAV RFC 4918. */
export const API_VERSION = 's3=SigV4/API-2024-11; sftp=RFC4254; webdav=RFC4918';
export const DOCS_URL = 'https://docs.aws.amazon.com/AmazonS3/latest/API/';

export const connectorManifest: ConnectorManifest = {
  key: 'storage-ext',
  direction: 'both',
  flag: 'ACOS_STORAGE_EXT_ENABLED',
  modes: ['read', 'draft', 'execute'],
  processes: ['legal-contract', 'board-resolution', 'hr-recruitment', 'knowledge-publish'],
  apiVersion: API_VERSION,
  docs: 'docs/connectors/storage-ext.md',
};
