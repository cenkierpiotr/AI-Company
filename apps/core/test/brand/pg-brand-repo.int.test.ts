// Wymaga Postgresa (ACOS_TEST_DATABASE_URL, kontener postgres-test). Nie uruchamiane bez Dockera.
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PgBrandRepo, DEFAULT_TEMPLATES, type BrandKit, type LetterheadTemplate } from '../../src/brand/index.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

let db: TestDb;
let pool: pg.Pool;
let repo: PgBrandRepo;
let a: string;
let b: string;
const ID = 'a0000000-0000-4000-8000-000000000001';
const now = new Date('2026-11-30T10:00:00Z');

beforeAll(async () => {
  db = await createTestDb('m2-t11-brand-repo', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  repo = new PgBrandRepo(pool);
  a = (await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`)).rows[0].id as string;
  b = (await pool.query(`INSERT INTO people (kind) VALUES ('human') RETURNING id`)).rows[0].id as string;
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

const tpl = (version: number, html = DEFAULT_TEMPLATES.letterhead): LetterheadTemplate => ({
  id: ID, kind: 'letterhead', version, html, status: 'pending', requestedBy: a, approvedBy: null, createdAt: now, decidedAt: null,
});

describe('PgBrandRepo (Postgres)', () => {
  it('kit: brak = null, najnowsza wersja wygrywa, logo opcjonalne', async () => {
    expect(await repo.latestKit()).toBeNull();
    const k: BrandKit = { version: 1, companyName: 'F', companyLine: 'L', contactEmail: 'k@f.pl', primaryColor: '#112233', updatedBy: a, createdAt: now };
    await repo.insertKit(k);
    await repo.insertKit({ ...k, version: 2, logoUrl: 'https://f.pl/l.png', logoBytes: 1000 });
    const l = await repo.latestKit();
    expect(l?.version).toBe(2);
    expect(l?.logoUrl).toBe('https://f.pl/l.png');
    expect(l?.logoBytes).toBe(1000);
  });
  it('szablon: pending, maxVersion, decide raz, aktywna = najwyzsza zatwierdzona', async () => {
    expect(await repo.maxVersion(ID)).toBe(0);
    await repo.insertTemplate(tpl(1));
    await repo.insertTemplate(tpl(2, `${DEFAULT_TEMPLATES.letterhead}<!-- v2 -->`));
    expect(await repo.maxVersion(ID)).toBe(2);
    expect(await repo.activeTemplate('letterhead')).toBeNull();
    expect(await repo.decideTemplate(ID, 1, 'approved', b, now)).toBe(true);
    expect(await repo.decideTemplate(ID, 1, 'rejected', b, now)).toBe(false);
    expect((await repo.activeTemplate('letterhead'))?.version).toBe(1);
    expect(await repo.decideTemplate(ID, 2, 'approved', b, now)).toBe(true);
    const act = await repo.activeTemplate('letterhead');
    expect(act?.version).toBe(2);
    expect(act?.approvedBy).toBe(b);
    expect((await repo.getTemplate(ID, 1))?.status).toBe('approved');
    expect(await repo.getTemplate(ID, 9)).toBeNull();
  });
  it('CHECK w bazie: papeteria bez {{ai_footer}} odrzucona, cztery oczy', async () => {
    await expect(repo.insertTemplate({ ...tpl(3), id: 'a0000000-0000-4000-8000-000000000002', html: '<p>bez</p>' })).rejects.toThrow();
    await repo.insertTemplate({ ...tpl(1), id: 'a0000000-0000-4000-8000-000000000003' });
    await expect(repo.decideTemplate('a0000000-0000-4000-8000-000000000003', 1, 'approved', a, now)).rejects.toThrow();
  });
});
