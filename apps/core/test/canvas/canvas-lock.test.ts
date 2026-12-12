import { describe, expect, it } from 'vitest';
import { CanvasConflictError, CanvasLockedError, InMemoryCanvasStore } from '../../src/canvas/canvas.js';

function setup() {
  let now = new Date('2026-12-02T10:00:00Z').getTime();
  const store = new InMemoryCanvasStore({ now: () => new Date(now) }, 60_000);
  return { store, advance: (ms: number) => (now += ms) };
}

describe('Shared Canvas: blokowanie optymistyczne', () => {
  it('dwie rownolegle edycje z tej samej wersji: jedna przechodzi, druga 409 z diffem', () => {
    const { store } = setup();
    const doc = store.create('d1', { subject: 'Temat', body: 'Tresc' });
    expect(doc.version).toBe(1);
    const a = store.edit('d1', { baseVersion: 1, editor: 'human:a', fields: { body: 'A' } });
    expect(a.version).toBe(2);
    let err: unknown;
    try {
      store.edit('d1', { baseVersion: 1, editor: 'agent:b', fields: { body: 'B', subject: 'Nowy' } });
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(CanvasConflictError);
    const c = err as CanvasConflictError;
    expect(c.status).toBe(409);
    expect(c.currentVersion).toBe(2);
    expect(c.diff).toEqual([
      { field: 'body', current: 'A', attempted: 'B' },
      { field: 'subject', current: 'Temat', attempted: 'Nowy' },
    ]);
    expect(store.get('d1').fields.body).toBe('A');
  });

  it('blokada: inny edytor dostaje 423 do czasu wygasniecia, potem moze edytowac', () => {
    const { store, advance } = setup();
    store.create('d1', { body: 'x' });
    store.acquireLock('d1', 'human:a');
    expect(() => store.edit('d1', { baseVersion: 1, editor: 'agent:b', fields: { body: 'y' } })).toThrow(CanvasLockedError);
    expect(() => store.acquireLock('d1', 'agent:b')).toThrow(CanvasLockedError);
    expect(store.edit('d1', { baseVersion: 1, editor: 'human:a', fields: { body: 'z' } }).version).toBe(2);
    advance(61_000);
    expect(store.edit('d1', { baseVersion: 2, editor: 'agent:b', fields: { body: 'y' } }).version).toBe(3);
  });

  it('wlasciciel moze odnowic i zwolnic blokade; obcy nie zwolni', () => {
    const { store, advance } = setup();
    store.create('d1', { body: 'x' });
    store.acquireLock('d1', 'human:a');
    advance(50_000);
    store.acquireLock('d1', 'human:a');
    advance(50_000);
    expect(() => store.releaseLock('d1', 'agent:b')).toThrow(CanvasLockedError);
    store.releaseLock('d1', 'human:a');
    expect(store.edit('d1', { baseVersion: 1, editor: 'agent:b', fields: { body: 'q' } }).version).toBe(2);
  });
});
