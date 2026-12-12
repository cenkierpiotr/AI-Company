import type { Queryable } from '../../safety/counter-store.js';
import type { RecipientResolver } from './types.js';
import { phoneLookupHash } from '../../address-book/phone-lookup.js';

// Resolver numerow nad ksiazka adresowa: recipientRef = address_book_contacts.id, numer tylko z pii_vault (phone_ref).
export interface PhoneVault {
  read(id: string): Promise<string>;
}

// Normalizacja do porownan: same cyfry (z zachowaniem wiodacego +), bez spacji, myslnikow i nawiasow.
export function normalizeNumber(n: string): string {
  const t = n.trim();
  return (t.startsWith('+') ? '+' : '') + t.replace(/\D/g, '');
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Fallback dla starych kontaktow bez skrotu (phone_lookup IS NULL): skan stronicowany kluczem id, bez twardego limitu.
export const LEGACY_SCAN_BATCH = 500;

export class PgRecipientResolver implements RecipientResolver {
  constructor(
    private readonly db: Queryable,
    private readonly vault: PhoneVault,
    private readonly lookupKey?: string,
  ) {}
  async numberFor(recipientRef: string): Promise<string | null> {
    if (!UUID.test(recipientRef)) return null;
    const res = await this.db.query(
      `SELECT phone_ref FROM address_book_contacts WHERE id = $1 AND archived_at IS NULL`,
      [recipientRef],
    );
    const ref = res.rows[0]?.['phone_ref'];
    if (typeof ref !== 'string') return null;
    try {
      return await this.vault.read(ref);
    } catch {
      return null;
    }
  }

  private async matches(phoneRef: unknown, want: string): Promise<boolean> {
    try {
      return normalizeNumber(await this.vault.read(String(phoneRef))) === want;
    } catch {
      return false; // zniszczony klucz lub brak rekordu: kontakt pomijamy
    }
  }

  async refForNumber(number: string): Promise<string | null> {
    const want = normalizeNumber(number);
    if (want.replace(/\D/g, '').length < 6) return null;
    // 1) zapytanie po indeksie skrotu; odczyt z vaulta weryfikuje trafienie (kolizje, zmiana klucza)
    const hit = await this.db.query(
      `SELECT id, phone_ref FROM address_book_contacts WHERE phone_lookup = $1::bytea AND phone_ref IS NOT NULL AND archived_at IS NULL ORDER BY id`,
      [phoneLookupHash(want, this.lookupKey)],
    );
    for (const r of hit.rows) if (await this.matches(r['phone_ref'], want)) return String(r['id']);
    // 2) stare kontakty bez skrotu: pelny skan stronicowany, trafienie dopisuje skrot (samoleczenie)
    let after = '00000000-0000-0000-0000-000000000000';
    for (;;) {
      const page = await this.db.query(
        `SELECT id, phone_ref FROM address_book_contacts WHERE phone_lookup IS NULL AND phone_ref IS NOT NULL AND archived_at IS NULL AND id > $1::uuid ORDER BY id LIMIT $2`,
        [after, LEGACY_SCAN_BATCH],
      );
      for (const r of page.rows) {
        if (await this.matches(r['phone_ref'], want)) {
          const id = String(r['id']);
          await this.db.query(`UPDATE address_book_contacts SET phone_lookup = $2::bytea WHERE id = $1::uuid AND phone_lookup IS NULL`, [id, phoneLookupHash(want, this.lookupKey)]).catch(() => undefined);
          return id;
        }
      }
      if (page.rows.length < LEGACY_SCAN_BATCH) return null;
      after = String(page.rows[page.rows.length - 1]!['id']);
    }
  }
}
