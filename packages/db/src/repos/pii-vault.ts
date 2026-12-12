import {
  decryptField,
  encryptField,
  CryptoError,
  type ShredLogSink,
  type SubjectKeyRecord,
  type SubjectKeyRepo,
  type SubjectKeys,
} from '@acos/crypto';
import type postgres from 'postgres';

interface KeyRow {
  subject_id: string;
  key_id: string;
  kek_id: string;
  wrapped_key: Buffer | null;
  destroyed_at: Date | null;
}

const toRecord = (r: KeyRow): SubjectKeyRecord => ({
  subjectId: r.subject_id,
  keyId: r.key_id,
  kekId: r.kek_id,
  wrappedKey: r.wrapped_key,
  destroyedAt: r.destroyed_at,
});

// Repo kluczy podmiotów na Postgresie (zamiast InMemorySubjectKeyRepo).
export class PgSubjectKeyRepo implements SubjectKeyRepo {
  constructor(private readonly sql: postgres.Sql) {}

  async get(subjectId: string): Promise<SubjectKeyRecord | undefined> {
    const [r] = await this.sql<KeyRow[]>`SELECT * FROM subject_keys WHERE subject_id = ${subjectId}`;
    return r ? toRecord(r) : undefined;
  }

  async put(r: SubjectKeyRecord): Promise<void> {
    await this.sql.begin(async (tx) => {
      await tx`INSERT INTO data_subjects (id) VALUES (${r.subjectId}) ON CONFLICT DO NOTHING`;
      await tx`
        INSERT INTO subject_keys (subject_id, key_id, kek_id, wrapped_key, destroyed_at)
        VALUES (${r.subjectId}, ${r.keyId}, ${r.kekId}, ${r.wrappedKey}, ${r.destroyedAt})`;
    });
  }

  async update(r: SubjectKeyRecord): Promise<void> {
    await this.sql`
      UPDATE subject_keys
      SET kek_id = ${r.kekId}, wrapped_key = ${r.wrappedKey}, destroyed_at = ${r.destroyedAt}
      WHERE subject_id = ${r.subjectId}`;
  }

  async list(): Promise<SubjectKeyRecord[]> {
    const rows = await this.sql<KeyRow[]>`SELECT * FROM subject_keys ORDER BY created_at, subject_id`;
    return rows.map(toRecord);
  }
}

export class PgShredLogSink implements ShredLogSink {
  constructor(private readonly sql: postgres.Sql) {}

  async record(e: { subjectId: string; keyId: string; destroyedAt: Date }): Promise<void> {
    await this.sql`
      INSERT INTO shred_log (subject_id, key_id, destroyed_at)
      VALUES (${e.subjectId}, ${e.keyId}, ${e.destroyedAt})
      ON CONFLICT (subject_id, key_id) DO NOTHING`;
  }
}

// Jedyna droga zapisu i odczytu PII: szyfrowanie kopertowe kluczem podmiotu.
export class PiiVaultRepo {
  constructor(
    private readonly sql: postgres.Sql,
    private readonly keys: SubjectKeys,
  ) {}

  async write(subjectId: string, field: string, value: string): Promise<{ id: string }> {
    const { keyId, ciphertext } = await encryptField(this.keys, subjectId, field, Buffer.from(value, 'utf8'));
    const [r] = await this.sql<{ id: string }[]>`
      INSERT INTO pii_vault (subject_id, key_id, field, ciphertext)
      VALUES (${subjectId}, ${keyId}, ${field}, ${ciphertext}) RETURNING id`;
    return { id: r!.id };
  }

  async read(id: string): Promise<string> {
    const [r] = await this.sql<{ subject_id: string; key_id: string; field: string; ciphertext: Buffer }[]>`
      SELECT subject_id, key_id, field, ciphertext FROM pii_vault WHERE id = ${id}`;
    if (!r) {
      throw new CryptoError('KEY_NOT_FOUND', `Brak rekordu pii_vault "${id}".`, 'Zweryfikuj referencję pii_ref.');
    }
    const plain = await decryptField(this.keys, r.subject_id, r.field, r.key_id, r.ciphertext);
    return plain.toString('utf8');
  }
}
