import { InMemorySecretStore } from '@acos/crypto';
import { FakeClock } from '@acos/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { PgAuditSink } from '../../src/audit/append.js';
import { AnchorService, FileWormStore, MemoryWormStore, verifyWithAnchors, type OtsClient } from '../../src/audit/anchor.js';
import { AUDIT_KEY_NAME } from '../../src/audit/hash.js';
import { verifyChain } from '../../src/audit/verify.js';
import type { NightModeSettings } from '../../src/settings/night-mode.js';
import { FakePool } from './fake-pool.js';

const actor = { kind: 'human' as const, id: randomUUID() };
const night: NightModeSettings = { enabled: true, start: '19:00', end: '06:55', tz: 'Europe/Warsaw' };
const noNight: NightModeSettings = { ...night, enabled: false };

async function buildChain(n: number, mutate?: (i: number) => string): Promise<{ pool: FakePool; key: Buffer }> {
  const pool = new FakePool();
  const key = randomBytes(32);
  const secrets = new InMemorySecretStore();
  await secrets.set(AUDIT_KEY_NAME, key);
  let t = Date.parse('2026-11-30T08:00:00.000Z');
  const sink = new PgAuditSink({ pool, secrets, clock: { now: () => new Date((t += 5)), nowMs: () => t } });
  for (let i = 0; i < n; i++) await sink.append({ actor, action: mutate ? mutate(i) : `a.${i}`, meta: { task_id: `t${i}` } });
  return { pool, key };
}

class FailingOts implements OtsClient {
  calls = 0;
  async submit(): Promise<Buffer> {
    this.calls++;
    throw new Error('ENETUNREACH');
  }
}
class OkOts implements OtsClient {
  calls = 0;
  async submit(): Promise<Buffer> {
    this.calls++;
    return Buffer.from('proof');
  }
}

// 2026-11-30 12:00 Warsaw = 11:00Z (dzień), 18:30Z = 19:30 Warsaw (cisza).
const DAY = new Date('2026-11-30T11:00:00.000Z');
const QUIET = new Date('2026-11-30T18:30:00.000Z');

describe('kotwiczenie głowy łańcucha', () => {
  let pool: FakePool;
  beforeEach(async () => {
    ({ pool } = await buildChain(5));
  });

  it('anchorOnce zapisuje głowę do WORM i audit_anchors (store worm, confirmed)', async () => {
    const worm = new MemoryWormStore();
    const svc = new AnchorService({ pool, worm, clock: new FakeClock(DAY), nightMode: () => noNight });
    expect(await svc.anchorOnce()).toBe('anchored');
    const all = await worm.readAll();
    expect(all).toHaveLength(1);
    expect(all[0]).toMatchObject({ seq: 5, chainHeadHash: pool.head.last_hash });
    expect(pool.anchors.find((a) => a.store === 'worm')).toMatchObject({ seq: 5, status: 'confirmed' });
  });

  it('nie dubluje kotwicy dla tej samej głowy', async () => {
    const worm = new MemoryWormStore();
    const svc = new AnchorService({ pool, worm, clock: new FakeClock(DAY), nightMode: () => noNight });
    await svc.anchorOnce();
    expect(await svc.anchorOnce()).toBe('unchanged');
    expect(await worm.readAll()).toHaveLength(1);
  });

  it('pusty łańcuch nie jest kotwiczony', async () => {
    const svc = new AnchorService({ pool: new FakePool(), worm: new MemoryWormStore(), clock: new FakeClock(DAY), nightMode: () => noNight });
    expect(await svc.anchorOnce()).toBe('empty');
  });

  it('w ciszy nocnej nie kotwiczy, również gdy proces działa w TZ=UTC', async () => {
    const prev = process.env['TZ'];
    process.env['TZ'] = 'UTC';
    try {
      const worm = new MemoryWormStore();
      const clock = new FakeClock(QUIET);
      const svc = new AnchorService({ pool, worm, clock, nightMode: () => night });
      expect(await svc.anchorOnce()).toBe('quiet');
      expect(await worm.readAll()).toHaveLength(0);
      clock.set(new Date('2026-12-01T05:56:00.000Z')); // 06:56 Warsaw, po ciszy
      expect(await svc.anchorOnce()).toBe('anchored');
    } finally {
      if (prev === undefined) delete process.env['TZ'];
      else process.env['TZ'] = prev;
    }
  });

  it('instancja bez ciszy nocnej kotwiczy o każdej porze', async () => {
    const svc = new AnchorService({ pool, worm: new MemoryWormStore(), clock: new FakeClock(QUIET), nightMode: () => noNight });
    expect(await svc.anchorOnce()).toBe('anchored');
  });
});

describe('kolejka OTS (brak sieci nie blokuje audytu)', () => {
  it('awaria OTS nie rzuca, kotwica WORM zapisana, wpis OTS zostaje pending', async () => {
    const { pool } = await buildChain(3);
    const ots = new FailingOts();
    const worm = new MemoryWormStore();
    const svc = new AnchorService({ pool, worm, ots, clock: new FakeClock(DAY), nightMode: () => noNight });
    await expect(svc.tick()).resolves.toBeDefined();
    expect(await worm.readAll()).toHaveLength(1);
    expect(pool.anchors.filter((a) => a.store === 'ots')).toMatchObject([{ status: 'pending' }]);
    expect(ots.calls).toBe(1);
    // audyt nadal działa
    expect((await verifyChain(pool)).ok).toBe(true);
  });

  it('po powrocie sieci kolejka jest opróżniana, proof zapisany', async () => {
    const { pool } = await buildChain(3);
    const clock = new FakeClock(DAY);
    const bad = new AnchorService({ pool, worm: new MemoryWormStore(), ots: new FailingOts(), clock, nightMode: () => noNight });
    await bad.tick();
    const ok = new OkOts();
    const good = new AnchorService({ pool, worm: new MemoryWormStore(), ots: ok, clock, nightMode: () => noNight });
    expect(await good.flushOts()).toEqual({ confirmed: 1, failed: 0 });
    expect(pool.anchors.find((a) => a.store === 'ots')).toMatchObject({ status: 'confirmed' });
  });

  it('egress OTS nie rusza się w ciszy nocnej', async () => {
    const { pool } = await buildChain(3);
    const ots = new OkOts();
    const svc = new AnchorService({ pool, worm: new MemoryWormStore(), ots, clock: new FakeClock(DAY), nightMode: () => noNight });
    await svc.anchorOnce(); // enqueue OTS
    const quiet = new AnchorService({ pool, worm: new MemoryWormStore(), ots, clock: new FakeClock(QUIET), nightMode: () => night });
    expect(await quiet.flushOts()).toEqual({ confirmed: 0, failed: 0 });
    expect(ots.calls).toBe(0);
  });

  it('OTS jest kolejkowany najwyżej raz na dobę', async () => {
    const { pool } = await buildChain(3);
    const clock = new FakeClock(DAY);
    const svc = new AnchorService({ pool, worm: new MemoryWormStore(), ots: new OkOts(), clock, nightMode: () => noNight });
    await svc.tick();
    clock.advance(3_600_000);
    await pool.query('SELECT 1 FROM audit_head WHERE id = 1');
    await buildMore(pool);
    await svc.tick();
    expect(pool.anchors.filter((a) => a.store === 'ots')).toHaveLength(1);
    expect(pool.anchors.filter((a) => a.store === 'worm')).toHaveLength(2);
  });
});

async function buildMore(pool: FakePool): Promise<void> {
  const prev = pool.rows[pool.rows.length - 1]!;
  pool.rows.push({ ...prev, seq: prev.seq + 1, prev_hash: prev.entry_hash, entry_hash: 'e'.repeat(64) });
  pool.head = { last_hash: 'e'.repeat(64), seq: prev.seq + 1 };
}

describe('verifyWithAnchors', () => {
  it('nienaruszony łańcuch z kotwicami jest poprawny', async () => {
    const { pool } = await buildChain(6);
    const worm = new MemoryWormStore();
    const svc = new AnchorService({ pool, worm, clock: new FakeClock(DAY), nightMode: () => noNight });
    await svc.anchorOnce();
    expect(await verifyWithAnchors(pool, worm)).toEqual({ ok: true, checked: 6, anchors: 1 });
  });

  it('wykrywa przepisanie CAŁEGO łańcucha od zera (sam verifyChain przechodzi)', async () => {
    const { pool } = await buildChain(6);
    const worm = new MemoryWormStore();
    const svc = new AnchorService({ pool, worm, clock: new FakeClock(DAY), nightMode: () => noNight });
    await svc.anchorOnce();
    // Administrator bazy buduje od zera spójny łańcuch o zmienionej treści (seq 2).
    const { pool: forged } = await buildChain(6, (i) => (i === 1 ? 'a.sfalszowane' : `a.${i}`));
    expect(await verifyChain(forged)).toEqual({ ok: true, checked: 6 });
    const r = await verifyWithAnchors(forged, worm);
    expect(r).toMatchObject({ ok: false, anchorSeq: 6 });
  });

  it('wykrywa obcięcie łańcucha poniżej kotwicy', async () => {
    const { pool } = await buildChain(6);
    const worm = new MemoryWormStore();
    await new AnchorService({ pool, worm, clock: new FakeClock(DAY), nightMode: () => noNight }).anchorOnce();
    const { pool: shorter } = await buildChain(3);
    const r = await verifyWithAnchors(shorter, worm);
    expect(r).toMatchObject({ ok: false, anchorSeq: 6 });
    expect((r as { reason: string }).reason).toMatch(/krótszy/);
  });

  it('przekazuje błąd samego łańcucha bez sprawdzania kotwic', async () => {
    const { pool } = await buildChain(4);
    pool.rows[1]!.action = 'x';
    const r = await verifyWithAnchors(pool, new MemoryWormStore());
    expect(r).toMatchObject({ ok: false });
  });
});

describe('FileWormStore', () => {
  const mk = (): string => join(mkdtempSync(join(tmpdir(), 'worm-')), 'anchors.jsonl');
  const rec = (seq: number) => ({ seq, chainHeadHash: seq.toString(16).padStart(64, '0'), anchoredAt: '2026-11-30T11:00:00.000Z' });

  it('dopisuje JSONL z łańcuchem rekordów i odczytuje go', async () => {
    const path = mk();
    const w = new FileWormStore(path);
    const a = await w.append(rec(1));
    const b = await w.append(rec(2));
    expect(b.prevRecordHash).toBe(a.recordHash);
    expect(readFileSync(path, 'utf8').trim().split('\n')).toHaveLength(2);
    expect(await new FileWormStore(path).readAll()).toEqual([a, b]);
  });

  it('wykrywa edycję rekordu w pliku WORM', async () => {
    const path = mk();
    const w = new FileWormStore(path);
    await w.append(rec(1));
    await w.append(rec(2));
    writeFileSync(path, readFileSync(path, 'utf8').replace(/"seq":1/, '"seq":9'));
    await expect(new FileWormStore(path).readAll()).rejects.toThrow(/WORM/);
  });

  it('wykrywa usunięcie rekordu ze środka', async () => {
    const path = mk();
    const w = new FileWormStore(path);
    await w.append(rec(1));
    await w.append(rec(2));
    await w.append(rec(3));
    const lines = readFileSync(path, 'utf8').trim().split('\n');
    writeFileSync(path, `${lines[0]}\n${lines[2]}\n`);
    await expect(new FileWormStore(path).readAll()).rejects.toThrow(/WORM/);
  });

  it('brak pliku to pusta lista', async () => {
    expect(await new FileWormStore(mk()).readAll()).toEqual([]);
  });
});
