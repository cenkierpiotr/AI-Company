export { createClient } from './client.js';
export { assertContiguous } from './ordering.js';
export { checksum, listMigrationFiles, migrate, DEFAULT_DIR } from './migrate.js';
export type { MigrateResult } from './migrate.js';
export { PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo } from './repos/pii-vault.js';
export { guardCrypto, toActionableError, type Guarded } from './repos/crypto-error.js';
export { ensureSubject, subjectIdFor } from './repos/subject-registry.js';
export { AgentIdentityRepo, type CreateIdentityInput, type NewProfileVersion } from './repos/agent-identity.js';
export {
  DEFAULT_STYLE_SIMILARITY_THRESHOLD,
  StyleProfileSchema,
  TONES,
  checkStyleUniqueness,
  styleSimilarity,
  type StyleProfile,
  type StyleViolation,
} from './identity/style.js';
export { provisionAppLogin } from './roles.js';
export { SERVICE_MANIFEST_NAME, registerServiceAgent, type SqlRunner, type TxRunner } from './service-agent.js';
