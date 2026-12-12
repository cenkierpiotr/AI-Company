import type { Queryable } from '../safety/counter-store.js';
import type { CodeRow, CodeStore } from './codes.js';
import type { PushSubscriptionRow, SubscriptionStore } from './push.js';
import type { CredentialRow, CredentialStore } from './webauthn.js';

// Adaptery Postgres dla chatops (migracja 0027). Kod trzymamy wylacznie jako HMAC (code_hash).

export class PgCodeStore implements CodeStore {
  constructor(private readonly db: Queryable) {}

  async insert(row: CodeRow): Promise<void> {
    await this.db.query(
      'INSERT INTO approval_codes (code_hash, inbox_item_id, payload_hash, expires_at) VALUES ($1, $2, $3, $4)',
      [row.codeHash, row.inboxItemId, row.payloadHash, row.expiresAt],
    );
  }

  async get(codeHash: string): Promise<CodeRow | null> {
    const r = await this.db.query(
      'SELECT code_hash, inbox_item_id, payload_hash, expires_at, used_at FROM approval_codes WHERE code_hash = $1',
      [codeHash],
    );
    const x = r.rows[0];
    if (!x) return null;
    return {
      codeHash: String(x['code_hash']),
      inboxItemId: String(x['inbox_item_id']),
      payloadHash: String(x['payload_hash']),
      expiresAt: new Date(x['expires_at'] as string | Date),
      usedAt: x['used_at'] === null || x['used_at'] === undefined ? null : new Date(x['used_at'] as string | Date),
    };
  }

  async markUsed(codeHash: string, at: Date): Promise<boolean> {
    const r = await this.db.query(
      'UPDATE approval_codes SET used_at = $2 WHERE code_hash = $1 AND used_at IS NULL RETURNING code_hash',
      [codeHash, at],
    );
    return r.rows.length === 1;
  }
}

export class PgSubscriptionStore implements SubscriptionStore {
  constructor(private readonly db: Queryable) {}

  async add(row: PushSubscriptionRow): Promise<void> {
    // Ten sam endpoint to to samo urzadzenie: ponowna rejestracja nie moze tworzyc duplikatow.
    await this.db.query(
      `INSERT INTO push_subscriptions (person_id, endpoint, keys) VALUES ($1, $2, $3::jsonb)
       ON CONFLICT (endpoint) DO UPDATE SET person_id = EXCLUDED.person_id, keys = EXCLUDED.keys`,
      [row.personId, row.endpoint, JSON.stringify(row.keys)],
    );
  }

  async listFor(personId: string): Promise<PushSubscriptionRow[]> {
    const r = await this.db.query('SELECT person_id, endpoint, keys FROM push_subscriptions WHERE person_id = $1', [personId]);
    return r.rows.map((x) => {
      const k = x['keys'] as { p256dh?: unknown; auth?: unknown } | null;
      return {
        personId: String(x['person_id']),
        endpoint: String(x['endpoint']),
        keys: { p256dh: String(k?.p256dh ?? ''), auth: String(k?.auth ?? '') },
      };
    });
  }

  async remove(endpoint: string): Promise<void> {
    await this.db.query('DELETE FROM push_subscriptions WHERE endpoint = $1', [endpoint]);
  }
}

export class PgCredentialStore implements CredentialStore {
  constructor(private readonly db: Queryable) {}

  async add(row: CredentialRow): Promise<void> {
    await this.db.query(
      `INSERT INTO webauthn_credentials (person_id, credential_id, public_key, counter, transports)
       VALUES ($1, $2, $3, $4, $5::jsonb)`,
      [row.personId, row.credentialId, Buffer.from(row.publicKey), row.counter, JSON.stringify(row.transports)],
    );
  }

  async get(credentialId: string): Promise<CredentialRow | null> {
    const r = await this.db.query(
      'SELECT person_id, credential_id, public_key, counter, transports FROM webauthn_credentials WHERE credential_id = $1',
      [credentialId],
    );
    const x = r.rows[0];
    if (!x) return null;
    const pk = x['public_key'] as Uint8Array;
    const tr = x['transports'];
    return {
      personId: String(x['person_id']),
      credentialId: String(x['credential_id']),
      publicKey: new Uint8Array(pk),
      counter: Number(x['counter']),
      transports: Array.isArray(tr) ? tr.map(String) : [],
    };
  }

  async listFor(personId: string): Promise<CredentialRow[]> {
    const r = await this.db.query(
      'SELECT person_id, credential_id, public_key, counter, transports FROM webauthn_credentials WHERE person_id = $1',
      [personId],
    );
    return r.rows.map((x) => ({
      personId: String(x['person_id']),
      credentialId: String(x['credential_id']),
      publicKey: new Uint8Array(x['public_key'] as Uint8Array),
      counter: Number(x['counter']),
      transports: Array.isArray(x['transports']) ? (x['transports'] as unknown[]).map(String) : [],
    }));
  }

  async setCounter(credentialId: string, counter: number): Promise<boolean> {
    // Licznik tylko do przodu (wykrywanie sklonowanego klucza).
    const r = await this.db.query(
      'UPDATE webauthn_credentials SET counter = $2 WHERE credential_id = $1 AND counter < $2 RETURNING credential_id',
      [credentialId, counter],
    );
    return r.rows.length === 1;
  }
}
