// Wymaga Postgresa z pgvector (ACOS_TEST_DATABASE_URL, kontener postgres-test). Uruchamiane tylko na serwerze testowym (test:int).
// M5 dogfooding, scenariusze S6-S9 (docs/compliance/m5-dogfooding.md). Dane syntetyczne, bez PII.
import { ProcedureStepSchema, type ProcedureStep } from '@acos/contracts';
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AclSubject } from '../../src/acl/filter.js';
import type { AuditPool } from '../../src/audit/pool.js';
import type { Embedder } from '../../src/kb/embed-job.js';
import { PgKbSearch } from '../../src/kb/pg-search.js';
import {
  acceptProposal, detectProposals, recordProposal, TRIGGER_MIN_COUNT,
} from '../../src/procedures/improvement.js';
import { loadCorrectionSignals, procedureEntity } from '../../src/procedures/correction-signals.js';
import { PgProcedureVersionWriter } from '../../src/procedures/pg-procedure-writer.js';
import { PgSopProposalStore } from '../../src/procedures/pg-sop-proposals.js';
import type { ProcedureDirectory } from '../../src/procedures/raci-validator.js';
import { createTestDb, type TestDb } from '../safety/pg-helper.js';

const DIM = 1024;
const basis = (i: number): number[] => Array.from({ length: DIM }, (_, k) => (k === i ? 1 : 0));
const lit = (v: number[]): string => `[${v.join(',')}]`;
const subject = (personId: string, kind: 'human' | 'agent' = 'human'): AclSubject => ({ kind, personId, teamIds: [], orgUnitIds: [] });

/** Deterministyczny stub embeddingow (bez zewnetrznego LLM): parafraza jest mapowana na ten sam wektor co artykul docelowy. */
class MapEmbedder implements Embedder {
  constructor(private readonly map: ReadonlyMap<string, number[]>) {}
  async embed(texts: string[]): Promise<number[][]> {
    return texts.map((t) => this.map.get(t) ?? basis(DIM - 1));
  }
}

let db: TestDb;
let pool: pg.Pool;
let humanA: string;
let humanB: string;
let agentP: string;
const dir: ProcedureDirectory = { kindOf: (id) => (id === agentP ? 'agent' : id === humanA || id === humanB ? 'human' : null) };

const auditPool = (): AuditPool => pool as unknown as AuditPool;
const person = async (kind: 'human' | 'agent'): Promise<string> =>
  (await pool.query(`INSERT INTO people (kind) VALUES ($1) RETURNING id`, [kind])).rows[0].id as string;

async function article(slug: string, content: string, vec: number[]): Promise<string> {
  const a = await pool.query(
    `INSERT INTO kb_articles (slug, title, body, state, trust, author_person_id, reviewed_by_person_id, published_at)
     VALUES ($1, $1, $2, 'published', 'trusted', $3, $4, now()) RETURNING id`,
    [slug, content, humanA, humanB],
  );
  const id = a.rows[0].id as string;
  await pool.query(`INSERT INTO kb_chunks (article_id, chunk_idx, content, embedding) VALUES ($1, 0, $2, $3::vector)`, [id, content, lit(vec)]);
  return id;
}
const grant = (articleId: string, personId: string, type: 'person' | 'agent' = 'person'): Promise<unknown> =>
  pool.query(`INSERT INTO kb_acl (article_id, subject_type, subject_id, permission, granted_by) VALUES ($1, $4, $2, 'read', $3)`, [articleId, personId, humanA, type]);

beforeAll(async () => {
  db = await createTestDb('w37-m5-scenarios-b', true);
  pool = new pg.Pool({ connectionString: db.url, max: 4 });
  humanA = await person('human');
  humanB = await person('human');
  agentP = await person('agent');
});
afterAll(async () => {
  await pool.end();
  await db.drop();
});

describe('S6: wyszukiwanie KB po identyfikatorze i po parafrazie (top 5)', () => {
  const PARAPHRASE = 'jak odzyskac pieniadze za zwrocony towar';
  let target: string;
  let reader: string;

  beforeAll(async () => {
    reader = await person('human');
    target = await article('kb-s6-zwrot-0042', 'Procedura KB-S6-0042: zwrot towaru i rozliczenie naleznosci', basis(0));
    await grant(target, reader);
    for (let i = 1; i <= 8; i++) {
      const id = await article(`kb-s6-inny-${i}`, `Artykul pomocniczy numer ${i} o temacie niezwiazanym z rozliczeniami`, basis(i));
      await grant(id, reader);
    }
  });

  const search = (q: string): Promise<string[]> =>
    new PgKbSearch(auditPool(), new MapEmbedder(new Map([[PARAPHRASE, basis(0)]])))
      .search(q, { limit: 5, subject: subject(reader) })
      .then((hits) => hits.map((h) => h.article_id));

  it('po identyfikatorze artykulu trafienie jest w top 5 (FTS)', async () => {
    expect(await search('KB-S6-0042')).toContain(target);
  });

  it('po parafrazie bez wspolnych slow trafienie jest w top 5 (wektor ze stubem embeddera)', async () => {
    const ids = await search(PARAPHRASE);
    expect(ids.length).toBeLessThanOrEqual(5);
    expect(ids).toContain(target);
  });
});

describe('S7: agent bez wpisu ACL, brak wyniku i brak roznicy w total', () => {
  let reader: string;
  let outsider: string;
  const Q = 'regulamin premii rocznej';

  const run = (who: string, kind: 'human' | 'agent', q: string): Promise<number> =>
    new PgKbSearch(auditPool(), new MapEmbedder(new Map([[q, basis(100)]])))
      .search(q, { limit: 50, subject: subject(who, kind) })
      .then((h) => h.length);

  beforeAll(async () => {
    reader = await person('human');
    outsider = await person('agent');
    const open = await article('kb-s7-otwarty', 'regulamin premii rocznej dla wszystkich zespolow', basis(100));
    await grant(open, reader);
    await grant(open, outsider, 'agent');
  });

  it('dodanie niedostepnego dokumentu nie zmienia total ani wyniku dla agenta bez wpisu ACL', async () => {
    const before = await run(outsider, 'agent', Q);
    const readerBefore = await run(reader, 'human', Q);
    const secret = await article('kb-s7-tajny', 'regulamin premii rocznej zarzadu tajny aneks', basis(100));
    await grant(secret, reader);
    expect(await run(outsider, 'agent', Q)).toBe(before);
    expect(await run(outsider, 'agent', 'regulamin premii rocznej zarzadu tajny aneks')).toBe(before);
    expect(await run(reader, 'human', Q)).toBe(readerBefore + 1);
  });

  it('agent bez zadnego wpisu ACL dostaje pusty wynik, rowniez po dokladnej tresci dokumentu', async () => {
    const lonely = await person('agent');
    expect(await run(lonely, 'agent', 'regulamin premii rocznej zarzadu tajny aneks')).toBe(0);
    expect(await run(lonely, 'agent', Q)).toBe(0);
  });
});

describe('S8: propozycja SOP po 5 tych samych poprawkach w 30 dniach', () => {
  const steps = (): ProcedureStep[] => [
    ProcedureStepSchema.parse({ no: 1, action: 'Zweryfikuj zgloszenie', raci: { responsible: [agentP], accountable: humanA } }),
  ];
  const store = (): PgSopProposalStore => new PgSopProposalStore(auditPool());

  async function procedure(): Promise<{ procedureId: string; versionId: string }> {
    const p = await pool.query(`INSERT INTO procedures (title, owner_person_id) VALUES ('Procedura syntetyczna S8', $1) RETURNING id`, [humanA]);
    const procedureId = p.rows[0].id as string;
    const v = await pool.query(
      `INSERT INTO procedure_versions (procedure_id, version_num, steps, created_by_actor) VALUES ($1, 1, $2::jsonb, 'agent:seed') RETURNING id`,
      [procedureId, JSON.stringify(steps())],
    );
    const versionId = v.rows[0].id as string;
    await pool.query(`UPDATE procedures SET current_version_id = $2 WHERE id = $1`, [procedureId, versionId]);
    return { procedureId, versionId };
  }

  async function corrections(procedureId: string, n: number, daysAgo: number[]): Promise<void> {
    for (let i = 0; i < n; i++) {
      await pool.query(
        `INSERT INTO eval_corrections (entity, before_hash, after_hash, reason_code, created_at)
         VALUES ($1, $2, $3, 'tone', now() - ($4::int * interval '1 day'))`,
        [procedureEntity(procedureId, 1), createHash('sha256').update(`b${procedureId}${i}`).digest('hex'), createHash('sha256').update(`a${procedureId}${i}`).digest('hex'), daysAgo[i] ?? 1],
      );
    }
  }

  async function detect(procedureId: string, versionId: string) {
    const nowRow = await pool.query(`SELECT now() AS n`);
    const now = nowRow.rows[0].n as Date;
    const from = new Date(now.getTime() - 31 * 86_400_000);
    const signals = await loadCorrectionSignals(auditPool(), from, now);
    return { now, drafts: detectProposals(signals, now, new Map([[procedureId, versionId]])) };
  }

  it('5 poprawek w 30 dniach daje draft z evidence, bez nowej wersji przed decyzja czlowieka', async () => {
    const { procedureId, versionId } = await procedure();
    await corrections(procedureId, TRIGGER_MIN_COUNT, [1, 3, 7, 14, 28]);
    const { drafts } = await detect(procedureId, versionId);
    expect(drafts).toHaveLength(1);
    const rec = await recordProposal(store(), drafts[0]!, randomUUID());
    expect(rec.ok).toBe(true);
    if (!rec.ok) return;
    expect(rec.value.status).toBe('draft');
    expect(rec.value.evidence.count).toBe(TRIGGER_MIN_COUNT);
    expect(rec.value.evidence.event_ids).toHaveLength(TRIGGER_MIN_COUNT);
    const n = await pool.query(`SELECT count(*)::int AS c FROM procedure_versions WHERE procedure_id = $1`, [procedureId]);
    expect(n.rows[0].c).toBe(1);

    // Agent nie moze wdrozyc; czlowiek moze, i dopiero wtedy powstaje wersja 2.
    const deps = { store: store(), writer: new PgProcedureVersionWriter(auditPool()), directory: dir };
    const now = (await pool.query(`SELECT now() AS n`)).rows[0].n as Date;
    const byAgent = await acceptProposal(deps, rec.value.id, { id: agentP, kind: 'agent', isActive: true }, steps(), now, randomUUID());
    expect(byAgent.ok).toBe(false);
    expect((await pool.query(`SELECT count(*)::int AS c FROM procedure_versions WHERE procedure_id = $1`, [procedureId])).rows[0].c).toBe(1);
    const byHuman = await acceptProposal(deps, rec.value.id, { id: humanA, kind: 'human', isActive: true }, steps(), now, randomUUID());
    expect(byHuman.ok).toBe(true);
    expect((await pool.query(`SELECT count(*)::int AS c FROM procedure_versions WHERE procedure_id = $1`, [procedureId])).rows[0].c).toBe(2);
  });

  it('4 poprawki albo poprawki starsze niz 30 dni nie daja propozycji', async () => {
    const a = await procedure();
    await corrections(a.procedureId, 4, [1, 2, 3, 4]);
    expect((await detect(a.procedureId, a.versionId)).drafts).toEqual([]);
    const b = await procedure();
    await corrections(b.procedureId, 5, [1, 2, 3, 4, 40]);
    expect((await detect(b.procedureId, b.versionId)).drafts).toEqual([]);
  });
});

// S9: sumy blobow. Logika odzwierciedla krok 6b w infra/ops/restore-test.sh (manifest `sha256sum`, rejestr blobs).
interface MirrorResult { code: 0 | 4 | 5; missing: string[] }

function sha(buf: Buffer): string {
  return createHash('sha256').update(buf).digest('hex');
}

/** Odpowiednik `sha256sum -c` na manifeście z backup.sh (`<sha>  ./sciezka`) w katalogu lustra. */
function manifestMatches(mirrorDir: string, manifest: string): boolean {
  for (const line of manifest.split('\n').filter(Boolean)) {
    const m = /^([0-9a-f]{64}) [ *](.+)$/.exec(line);
    if (!m) return false;
    try {
      if (sha(readFileSync(join(mirrorDir, m[2]!))) !== m[1]) return false;
    } catch {
      return false;
    }
  }
  return true;
}

async function verifyMirror(mirrorDir: string, manifest: string, registry: Array<{ key: string }>): Promise<MirrorResult> {
  if (!manifestMatches(mirrorDir, manifest)) return { code: 4, missing: [] };
  const missing: string[] = [];
  for (const { key } of registry) {
    const r = await pool.query(`SELECT shredded FROM blobs WHERE key = $1`, [key]);
    if (r.rows[0]?.shredded === true) continue;
    try {
      readFileSync(join(mirrorDir, key));
    } catch {
      missing.push(key);
    }
  }
  return { code: missing.length > 0 ? 5 : 0, missing };
}

describe('S9: test odtwarzania z blobami', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const script = join(here, '..', '..', '..', '..', 'infra', 'ops', 'restore-test.sh');
  let tmp: string;
  const objects: Record<string, string> = { 'docs/s9-a.bin': 'syntetyczna tresc A', 'docs/s9-b.bin': 'syntetyczna tresc B', 'docs/s9-shred.bin': 'zniszczony' };

  beforeAll(async () => {
    tmp = mkdtempSync(join(tmpdir(), 'acos-s9-'));
    for (const [key, content] of Object.entries(objects)) {
      mkdirSync(dirname(join(tmp, key)), { recursive: true });
      writeFileSync(join(tmp, key), content);
      await pool.query(`INSERT INTO blobs (key, sha256, size, shredded) VALUES ($1, $2, $3, $4)`, [
        key, sha(Buffer.from(content)), content.length, key === 'docs/s9-shred.bin',
      ]);
    }
  });
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const manifest = (): string =>
    Object.entries(objects).map(([k, c]) => `${sha(Buffer.from(c))}  ./${k}`).sort().join('\n') + '\n';
  const registry = (): Array<{ key: string }> => Object.keys(objects).map((key) => ({ key }));

  it('skrypt restore-test.sh zawiera weryfikacje sum blobow (ochrona przed rozjazdem logiki)', () => {
    const src = readFileSync(script, 'utf8');
    expect(src).toContain('sha256sum -c --quiet "$BACKUP_DIR/blobs-$D.sha256"');
    expect(src).toContain('blobs-$D.tsv');
  });

  it('zgodne sumy i komplet obiektow daja kod 0', async () => {
    expect(await verifyMirror(tmp, manifest(), registry())).toEqual({ code: 0, missing: [] });
  });

  it('zmieniony obiekt daje kod 4 (suma kontrolna)', async () => {
    writeFileSync(join(tmp, 'docs/s9-a.bin'), 'uszkodzona tresc');
    expect((await verifyMirror(tmp, manifest(), registry())).code).toBe(4);
    writeFileSync(join(tmp, 'docs/s9-a.bin'), objects['docs/s9-a.bin']!);
  });

  it('brak obiektu niezniszczonego wiersza daje kod 5, brak obiektu zniszczonego jest pomijany', async () => {
    rmSync(join(tmp, 'docs/s9-shred.bin'));
    const onlyShredMissing = Object.entries(objects).filter(([k]) => k !== 'docs/s9-shred.bin')
      .map(([k, c]) => `${sha(Buffer.from(c))}  ./${k}`).sort().join('\n') + '\n';
    expect(await verifyMirror(tmp, onlyShredMissing, registry())).toEqual({ code: 0, missing: [] });
    rmSync(join(tmp, 'docs/s9-b.bin'));
    const r = await verifyMirror(tmp, onlyShredMissing.split('\n').filter((l) => !l.includes('s9-b')).join('\n') + '\n', registry());
    expect(r).toEqual({ code: 5, missing: ['docs/s9-b.bin'] });
  });

  const backupDir = process.env['ACOS_RESTORE_TEST_BACKUP_DIR'];
  const ageIdentity = process.env['ACOS_RESTORE_TEST_AGE_IDENTITY'];
  const haveDocker = spawnSync('docker', ['--version'], { stdio: 'ignore' }).status === 0;
  const canRun = haveDocker && Boolean(backupDir) && Boolean(ageIdentity);

  // Pominiecie jawne: wymaga Dockera oraz ACOS_RESTORE_TEST_BACKUP_DIR i ACOS_RESTORE_TEST_AGE_IDENTITY (kopia z blobami).
  it.skipIf(!canRun)('infra/ops/restore-test.sh na kopii z blobami konczy sie kodem 0 (lub 75 w ciszy nocnej)', () => {
    const r = spawnSync('bash', [script], {
      env: { ...process.env, BACKUP_DIR: backupDir ?? '', AGE_IDENTITY: ageIdentity ?? '' },
      encoding: 'utf8',
      timeout: 600_000,
    });
    expect([0, 75]).toContain(r.status);
    if (r.status === 0) expect(r.stdout).toContain('bloby (M5-T01): zgodne');
  }, 700_000);
});
