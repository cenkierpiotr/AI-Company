import { describe, expect, it } from 'vitest';
import { CanvasConflictError, CanvasLockedError } from '../../src/canvas/canvas.js';
import { InMemoryCanvasContent, PgCanvasStore } from '../../src/canvas/pg-canvas.js';
import { FakeCanvasPool } from './fake-canvas-pool.js';

function setup() {
  let now = new Date('2026-12-02T10:00:00Z').getTime();
  const pool = new FakeCanvasPool();
  const store = new PgCanvasStore(pool, new InMemoryCanvasContent(), { now: () => new Date(now) }, 60_000);
  return { pool, store, advance: (ms: number) => (now += ms) };
}

describe('PgCanvasStore: blokowanie optymistyczne na Pg', () => {
  it('create/get: wersja 1, tresc tylko przez content_ref (brak pol w wierszu)', async () => {
    const { store, pool } = setup();
    const doc = await store.create('d1', { subject: 'Temat', body: 'Jan Kowalski' });
    expect(doc.version).toBe(1);
    expect((await store.get('d1')).fields).toEqual({ subject: 'Temat', body: 'Jan Kowalski' });
    expect(JSON.stringify([...pool.docs.values()])).not.toMatch(/Kowalski|Temat/);
    await expect(store.create('d1', {})).rejects.toThrow(/juz istnieje/);
    await expect(store.get('brak')).rejects.toThrow(/Brak dokumentu/);
  });

  it('dwie edycje z tej samej wersji: jedna przechodzi, druga 409 z diffem', async () => {
    const { store } = setup();
    await store.create('d1', { subject: 'Temat', body: 'Tresc' });
    const a = await store.edit('d1', { baseVersion: 1, editor: 'human:a', fields: { body: 'A' } });
    expect(a.version).toBe(2);
    expect(a.fields).toEqual({ subject: 'Temat', body: 'A' });
    const err = await store.edit('d1', { baseVersion: 1, editor: 'agent:b', fields: { body: 'B', subject: 'Nowy' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CanvasConflictError);
    const c = err as CanvasConflictError;
    expect(c.status).toBe(409);
    expect(c.currentVersion).toBe(2);
    expect(c.diff).toEqual([
      { field: 'body', current: 'A', attempted: 'B' },
      { field: 'subject', current: 'Temat', attempted: 'Nowy' },
    ]);
  });

  it('przegrany wyscig miedzy odczytem a UPDATE tez konczy sie 409 (WHERE version)', async () => {
    const { store, pool } = setup();
    await store.create('d1', { body: 'x' });
    pool.beforeEditUpdate = () => {
      pool.beforeEditUpdate = null;
      const r = pool.docs.get('d1')!;
      r.version = 2;
    };
    const err = await store.edit('d1', { baseVersion: 1, editor: 'human:a', fields: { body: 'y' } }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(CanvasConflictError);
    expect((err as CanvasConflictError).currentVersion).toBe(2);
  });

  it('blokada miekka: 423 dla innego edytora, wlasciciel edytuje, wygasa po TTL, zwolnienie', async () => {
    const { store, advance } = setup();
    await store.create('d1', { body: 'x' });
    await store.acquireLock('d1', 'human:a');
    await expect(store.edit('d1', { baseVersion: 1, editor: 'agent:b', fields: { body: 'y' } })).rejects.toBeInstanceOf(CanvasLockedError);
    await expect(store.acquireLock('d1', 'agent:b')).rejects.toBeInstanceOf(CanvasLockedError);
    await expect(store.releaseLock('d1', 'agent:b')).rejects.toBeInstanceOf(CanvasLockedError);
    expect((await store.edit('d1', { baseVersion: 1, editor: 'human:a', fields: { body: 'z' } })).version).toBe(2);
    advance(61_000);
    expect((await store.edit('d1', { baseVersion: 2, editor: 'agent:b', fields: { body: 'w' } })).version).toBe(3);
    await store.acquireLock('d1', 'agent:b');
    await store.releaseLock('d1', 'agent:b');
    expect((await store.get('d1')).lockedBy).toBeNull();
  });
});
