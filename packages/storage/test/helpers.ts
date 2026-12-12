import { randomBytes } from 'node:crypto';
import { InMemorySecretStore, InMemorySubjectKeyRepo, SubjectKeys } from '@acos/crypto';
import { EncryptedBlobStore } from '../src/app-encryption.js';
import { MemoryBlobStore } from '../src/memory-adapter.js';

export const T0 = new Date('2026-11-30T10:00:00.000Z');

export function makeClock(start = T0) {
  let t = start.getTime();
  return { now: () => new Date(t), advanceDays: (d: number) => { t += d * 86_400_000; } };
}

export async function makeStack() {
  const clock = makeClock();
  const secrets = new InMemorySecretStore();
  await secrets.set('kek-1', randomBytes(32));
  const noop = () => undefined;
  const keys = new SubjectKeys({
    secrets,
    repo: new InMemorySubjectKeyRepo(),
    shredLog: { record: async () => undefined },
    logger: { debug: noop, info: noop, warn: noop, error: noop },
    now: clock.now,
  });
  const inner = new MemoryBlobStore(clock.now);
  const store = new EncryptedBlobStore(inner, keys);
  return { clock, keys, inner, store };
}
