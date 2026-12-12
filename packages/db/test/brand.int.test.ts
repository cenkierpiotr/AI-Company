import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createTestDb, type TestDb } from './helpers/pg.js';

// Wymaga Postgresa (CI). Sprawdza ograniczenia migracji 0031 na prawdziwej bazie.
describe('brand (Postgres)', () => {
  let t: TestDb;
  let a: string;
  let b: string;

  beforeAll(async () => {
    t = await createTestDb('brand', true);
    const rows = await t.sql`INSERT INTO people (kind) VALUES ('human'), ('human') RETURNING id`;
    a = String(rows[0]?.['id']);
    b = String(rows[1]?.['id']);
  });
  afterAll(async () => {
    await t.drop();
  });

  const tpl = (kind: string, html: string) => t.sql`
    INSERT INTO letterhead_templates (kind, version, html, requested_by) VALUES (${kind}, 1, ${html}, ${a})`;

  it('papeteria bez znacznika stopki AI jest odrzucona przez baze', async () => {
    await expect(tpl('footer', '<p>brak</p>')).rejects.toThrow();
    await tpl('footer', '<p>{{ai_footer}}</p>');
  });

  it('autor nie moze zatwierdzic wlasnej zmiany', async () => {
    const r = await t.sql`INSERT INTO letterhead_templates (kind, version, html, requested_by)
      VALUES ('signature', 1, '<p>x</p>', ${a}) RETURNING id`;
    const id = String(r[0]?.['id']);
    await expect(t.sql`UPDATE letterhead_templates SET status = 'approved', approved_by = ${a}, decided_at = now() WHERE id = ${id}`).rejects.toThrow();
    await t.sql`UPDATE letterhead_templates SET status = 'approved', approved_by = ${b}, decided_at = now() WHERE id = ${id}`;
  });

  it('logo tylko https i limit rozmiaru', async () => {
    const ins = (url: string, bytes: number) => t.sql`
      INSERT INTO brand_kits (version, company_name, company_line, contact_email, logo_url, logo_bytes, updated_by)
      VALUES (1, 'F', 'NIP 1', 'a@f.pl', ${url}, ${bytes}, ${a})`;
    await expect(ins('http://x.pl/a.png', 10)).rejects.toThrow();
    await expect(ins('https://x.pl/a.png', 600000)).rejects.toThrow();
    await ins('https://x.pl/a.png', 1000);
  });
});
