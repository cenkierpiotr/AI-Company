import { InMemorySecretStore, SubjectKeys, CryptoError, type Logger } from '@acos/crypto';
import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgShredLogSink, PgSubjectKeyRepo, PiiVaultRepo } from '../src/repos/pii-vault.js';
import { createTestDb, type TestDb } from './helpers/pg.js';

const silent: Logger = { debug() {}, info() {}, warn() {}, error() {} };

describe('PII vault (Postgres)', () => {
  let t: TestDb;
  let keys: SubjectKeys;
  let secrets: InMemorySecretStore;
  let vault: PiiVaultRepo;
  beforeAll(async () => {
    t = await createTestDb('pii-vault.int', true);
    secrets = new InMemorySecretStore();
    await secrets.set('kek-1', randomBytes(32));
    keys = new SubjectKeys({
      secrets,
      repo: new PgSubjectKeyRepo(t.sql),
      shredLog: new PgShredLogSink(t.sql),
      logger: silent,
      now: () => new Date(),
    });
    vault = new PiiVaultRepo(t.sql, keys);
  });
  afterAll(async () => {
    await t.drop();
  });

  it('zapis i odczyt PII round-trip; w bazie leży szyfrogram, nie jawny tekst', async () => {
    const subject = randomUUID();
    const { id } = await vault.write(subject, 'email', 'jan@example.com');
    expect(await vault.read(id)).toBe('jan@example.com');
    const [row] = await t.sql`SELECT field, ciphertext FROM pii_vault WHERE id = ${id}`;
    expect(row?.field).toBe('email');
    expect(Buffer.from(row!.ciphertext).includes(Buffer.from('jan@example.com'))).toBe(false);
  });

  it('rejestr podmiotów i subject_keys: wrapped_key bytea, brak zniszczenia po utworzeniu', async () => {
    const subject = randomUUID();
    await vault.write(subject, 'name', 'Anna');
    const [ds] = await t.sql`SELECT count(*)::int AS n FROM data_subjects WHERE id = ${subject}`;
    expect(ds?.n).toBe(1);
    const [k] = await t.sql`SELECT wrapped_key, destroyed_at FROM subject_keys WHERE subject_id = ${subject}`;
    expect(Buffer.isBuffer(k?.wrapped_key)).toBe(true);
    expect(k?.destroyed_at).toBeNull();
  });

  it('shredding: wiersze zostają, klucz zerowany, odczyt zwraca SUBJECT_SHREDDED, wpis w shred_log', async () => {
    const subject = randomUUID();
    const { id } = await vault.write(subject, 'phone', '+48123456789');
    await keys.shred(subject);
    const [pv] = await t.sql`SELECT count(*)::int AS n FROM pii_vault WHERE subject_id = ${subject}`;
    expect(pv?.n).toBe(1);
    const [k] = await t.sql`SELECT wrapped_key, destroyed_at FROM subject_keys WHERE subject_id = ${subject}`;
    expect(k?.wrapped_key).toBeNull();
    expect(k?.destroyed_at).not.toBeNull();
    await expect(vault.read(id)).rejects.toMatchObject({ code: 'SUBJECT_SHREDDED' });
    await expect(vault.read(id)).rejects.toBeInstanceOf(CryptoError);
    const [sl] = await t.sql`SELECT count(*)::int AS n FROM shred_log WHERE subject_id = ${subject}`;
    expect(sl?.n).toBe(1);
    await keys.shred(subject);
    const [sl2] = await t.sql`SELECT count(*)::int AS n FROM shred_log WHERE subject_id = ${subject}`;
    expect(sl2?.n).toBe(1);
  });

  it('CHECK: wrapped_key NULL wymaga destroyed_at i odwrotnie', async () => {
    const subject = randomUUID();
    await t.sql`INSERT INTO data_subjects (id) VALUES (${subject})`;
    await expect(
      t.sql`INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key) VALUES (${subject}, ${randomUUID()}, 'kek-1', NULL)`,
    ).rejects.toThrow();
  });

  it('rotacja KEK przez Pg repo nie psuje odczytu', async () => {
    const subject = randomUUID();
    const { id } = await vault.write(subject, 'email', 'x@y.pl');
    await secrets.set('kek-2', randomBytes(32));
    expect(await keys.rotateKek('kek-2')).toBeGreaterThan(0);
    const [k] = await t.sql`SELECT kek_id FROM subject_keys WHERE subject_id = ${subject}`;
    expect(k?.kek_id).toBe('kek-2');
    expect(await vault.read(id)).toBe('x@y.pl');
  });

  it('FK people.display_name_ref wskazuje rekord pii_vault', async () => {
    const subject = randomUUID();
    const { id } = await vault.write(subject, 'display_name', 'Jan Kowalski');
    const [p] = await t.sql<{ id: string }[]>`
      INSERT INTO people (kind, display_name_ref) VALUES ('human', ${id}) RETURNING id`;
    expect(p?.id).toBeTruthy();
    await expect(
      t.sql`INSERT INTO people (kind, display_name_ref) VALUES ('human', ${randomUUID()})`,
    ).rejects.toThrow(/foreign key|display_name_ref/i);
  });
});
