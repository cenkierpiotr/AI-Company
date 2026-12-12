import { InMemorySecretStore } from '../src/secret-store.js';
import {
  InMemorySubjectKeyRepo,
  SubjectKeys,
  type Logger,
  type ShredLogSink,
} from '../src/subject-keys.js';
import { randomBytes } from 'node:crypto';

export const FIXED_NOW = new Date('2026-11-30T10:00:00.000Z');

export interface LogEntry {
  level: string;
  msg: string;
  meta?: Record<string, unknown> | undefined;
}

export function collectingLogger(): { logger: Logger; entries: LogEntry[] } {
  const entries: LogEntry[] = [];
  const mk = (level: string) => (msg: string, meta?: Record<string, unknown>) => {
    entries.push({ level, msg, meta });
  };
  return {
    logger: { debug: mk('debug'), info: mk('info'), warn: mk('warn'), error: mk('error') },
    entries,
  };
}

export async function makeKeys() {
  const secrets = new InMemorySecretStore();
  const kek1 = randomBytes(32);
  await secrets.set('kek-1', kek1);
  const repo = new InMemorySubjectKeyRepo();
  const shredded: Array<{ subjectId: string; keyId: string; destroyedAt: Date }> = [];
  const shredLog: ShredLogSink = {
    record: async (e) => {
      shredded.push(e);
    },
  };
  const { logger, entries } = collectingLogger();
  const keys = new SubjectKeys({ secrets, repo, shredLog, logger, now: () => FIXED_NOW });
  return { keys, secrets, repo, shredded, entries, kek1 };
}
