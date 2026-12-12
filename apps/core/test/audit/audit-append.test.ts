import { InMemorySecretStore } from '@acos/crypto';
import { createHash, createHmac, randomBytes, randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { canonicalize } from '../../src/audit/canonical.js';
import { AUDIT_KEY_NAME, GENESIS_HASH, computeEntryHash, computePayloadHash, formatTs } from '../../src/audit/hash.js';
import { ALLOWED_META_KEYS, validateMeta } from '../../src/audit/meta.js';
import { PgAuditSink } from '../../src/audit/append.js';
import { FakePool } from './fake-pool.js';

const actorId = randomUUID();
const clock = { now: () => new Date('2026-11-30T10:00:00.123Z'), nowMs: () => Date.parse('2026-11-30T10:00:00.123Z') };

describe('serializacja kanoniczna (JCS, RFC 8785)', () => {
  it('sortuje klucze rekurencyjnie i nie dodaje białych znaków', () => {
    expect(canonicalize({ b: 1, a: [true, null, 'x'], c: { z: 1, y: 2 } })).toBe('{"a":[true,null,"x"],"b":1,"c":{"y":2,"z":1}}');
  });
  it('sortuje po jednostkach UTF-16 i serializuje liczby jak ECMAScript', () => {
    expect(canonicalize({ 'ą': 1, a: 2 })).toBe('{"a":2,"ą":1}');
    expect(canonicalize([1e21, 0.5, -0, 100])).toBe('[1e+21,0.5,0,100]');
  });
  it('odrzuca undefined, NaN i Infinity', () => {
    expect(() => canonicalize({ a: undefined })).toThrow();
    expect(() => canonicalize(NaN)).toThrow();
    expect(() => canonicalize(Infinity)).toThrow();
  });
});

describe('allowlista meta (bez PII)', () => {
  it('odrzuca klucz email i inne spoza allowlisty', () => {
    expect(() => validateMeta({ email: 'jan@example.com' })).toThrow(/email/);
    expect(() => validateMeta({ pesel: '1' })).toThrow(/pesel/);
  });
  it('przyjmuje klucze z allowlisty z wartościami skalarnymi', () => {
    const k = [...ALLOWED_META_KEYS][0]!;
    expect(validateMeta({ [k]: 'abc' })).toEqual({ [k]: 'abc' });
  });
  it('odrzuca wartości nieskalarne i zbyt długie napisy', () => {
    const k = [...ALLOWED_META_KEYS][0]!;
    expect(() => validateMeta({ [k]: { a: 1 } })).toThrow();
    expect(() => validateMeta({ [k]: 'x'.repeat(257) })).toThrow();
  });
});

describe('hashe', () => {
  it('payload_hash to HMAC-SHA256 kanonicznego payloadu, a nie goły SHA-256', () => {
    const key = randomBytes(32);
    const h = computePayloadHash(key, { pesel: '90010112345' });
    expect(h).toBe(createHmac('sha256', key).update('{"pesel":"90010112345"}').digest('hex'));
    expect(h).not.toBe(createHash('sha256').update('{"pesel":"90010112345"}').digest('hex'));
    expect(computePayloadHash(randomBytes(32), { pesel: '90010112345' })).not.toBe(h);
  });
  it('ts ma format UTC z milisekundami', () => {
    expect(formatTs(new Date('2026-11-30T10:00:00.1Z'))).toBe('2026-11-30T10:00:00.100Z');
  });
  it('entry_hash zależy od każdego pola', () => {
    const base = {
      prevHash: GENESIS_HASH, payloadHash: 'a'.repeat(64), actor: actorId, actorKind: 'human' as const,
      action: 'x.y', piiRef: null, meta: {}, ts: '2026-11-30T10:00:00.000Z',
    };
    const h = computeEntryHash(base);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const change of [{ action: 'x.z' }, { actor: randomUUID() }, { actorKind: 'agent' as const }, { piiRef: randomUUID() }, { meta: { task_id: '1' } }, { ts: '2026-11-30T10:00:00.001Z' }, { prevHash: 'b'.repeat(64) }, { payloadHash: 'c'.repeat(64) }]) {
      expect(computeEntryHash({ ...base, ...change })).not.toBe(h);
    }
  });
});

describe('PgAuditSink.append', () => {
  let pool: FakePool;
  let secrets: InMemorySecretStore;
  let sink: PgAuditSink;
  beforeEach(async () => {
    pool = new FakePool();
    secrets = new InMemorySecretStore();
    await secrets.set(AUDIT_KEY_NAME, randomBytes(32));
    sink = new PgAuditSink({ pool, secrets, clock });
  });

  it('pierwszy wpis ma prev_hash = 64 zera, kolejny wskazuje na poprzedni', async () => {
    await sink.append({ actor: { kind: 'system', id: actorId }, action: 'a.one' });
    await sink.append({ actor: { kind: 'system', id: actorId }, action: 'a.two', meta: { task_id: 't1' } });
    expect(pool.rows[0]!.prev_hash).toBe('0'.repeat(64));
    expect(pool.rows[1]!.prev_hash).toBe(pool.rows[0]!.entry_hash);
    expect(pool.rows.map((r) => r.seq)).toEqual([1, 2]);
    expect(pool.head).toEqual({ last_hash: pool.rows[1]!.entry_hash, seq: 2 });
  });

  it('zapisany entry_hash zgadza się z przeliczeniem, ts w UTC z ms', async () => {
    await sink.append({ actor: { kind: 'human', id: actorId }, action: 'a.one', meta: { task_id: 't1' } });
    const r = pool.rows[0]!;
    expect(r.ts.toISOString()).toBe('2026-11-30T10:00:00.123Z');
    expect(
      computeEntryHash({
        prevHash: r.prev_hash, payloadHash: r.payload_hash, actor: r.actor, actorKind: 'human',
        action: r.action, piiRef: r.pii_ref, meta: r.meta, ts: formatTs(r.ts),
      }),
    ).toBe(r.entry_hash);
  });

  it('payload trafia do bazy wyłącznie jako HMAC, nigdy jawnie', async () => {
    await sink.append({ actor: { kind: 'human', id: actorId }, action: 'a.one', payload: { email: 'jan@example.com' } });
    expect(JSON.stringify(pool.inserts)).not.toContain('jan@example.com');
    expect(pool.rows[0]!.payload_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('odrzuca meta z PII oraz actor niebędący UUID, bez zapisu', async () => {
    await expect(sink.append({ actor: { kind: 'human', id: actorId }, action: 'a', meta: { email: 'x@y.pl' } })).rejects.toThrow(/email/);
    await expect(sink.append({ actor: { kind: 'human', id: 'jan.kowalski' }, action: 'a' })).rejects.toThrow(/UUID/);
    expect(pool.rows).toHaveLength(0);
  });

  it('brak klucza audytu w SecretStore jest błędem', async () => {
    const bad = new PgAuditSink({ pool, secrets: new InMemorySecretStore(), clock });
    await expect(bad.append({ actor: { kind: 'system', id: actorId }, action: 'a' })).rejects.toThrow();
  });
});
