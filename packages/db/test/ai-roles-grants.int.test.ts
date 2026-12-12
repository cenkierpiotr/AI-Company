import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import postgres from 'postgres';

// Wymaga Postgresa z zastosowanymi migracjami (TEST_DATABASE_URL); bez niego pomijane.
const url = process.env['TEST_DATABASE_URL'];
const PERSONAL = ['people', 'team_members', 'pii_vault', 'user_accounts'];

describe.skipIf(!url)('role AI HR/CEO: granty (int)', () => {
  let sql: ReturnType<typeof postgres>;
  beforeAll(() => {
    sql = postgres(url as string);
  });
  afterAll(async () => {
    await sql.end();
  });

  for (const role of ['acos_ai_hr', 'acos_ai_ceo']) {
    it(`${role}: brak SELECT na tabelach osobowych`, async () => {
      for (const t of PERSONAL) {
        const [r] = await sql`SELECT has_table_privilege(${role}, ${t}, 'SELECT') AS ok`;
        expect(r?.['ok'], `${role} na ${t}`).toBe(false);
      }
    });
    it(`${role}: SELECT na agent_manifests, brak zapisu`, async () => {
      const [r] = await sql`SELECT has_table_privilege(${role}, 'agent_manifests', 'SELECT') AS s,
        has_table_privilege(${role}, 'agent_manifests', 'INSERT') AS i`;
      expect(r?.['s']).toBe(true);
      expect(r?.['i']).toBe(false);
    });
  }
});
