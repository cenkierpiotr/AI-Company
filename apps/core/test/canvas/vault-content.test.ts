import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { CanvasConflictError } from '../../src/canvas/canvas.js';
import { PgCanvasStore } from '../../src/canvas/pg-canvas.js';
import { CANVAS_CONTENT_FIELD, CANVAS_CONTENT_SUBJECT, PiiVaultCanvasContent, type CanvasVault } from '../../src/canvas/vault-content.js';
import { FakeCanvasPool } from './fake-canvas-pool.js';

class FakeVault implements CanvasVault {
  readonly rows = new Map<string, { subjectId: string; field: string; value: string }>();
  async write(subjectId: string, field: string, value: string) {
    const id = randomUUID();
    this.rows.set(id, { subjectId, field, value });
    return { id };
  }
  async read(id: string) {
    const r = this.rows.get(id);
    if (!r) throw new Error('KEY_NOT_FOUND');
    return r.value;
  }
}

const clock = { now: () => new Date('2026-12-01T10:00:00Z') };

describe('PiiVaultCanvasContent', () => {
  it('put zapisuje JSON do vaultu pod stalym podmiotem, get odtwarza pola', async () => {
    const vault = new FakeVault();
    const c = new PiiVaultCanvasContent(vault);
    const ref = await c.put({ a: 'Jan Kowalski', b: 'x' });
    expect(vault.rows.get(ref)).toMatchObject({ subjectId: CANVAS_CONTENT_SUBJECT, field: CANVAS_CONTENT_FIELD });
    expect(await c.get(ref)).toEqual({ a: 'Jan Kowalski', b: 'x' });
  });
  it('get odrzuca tresc o zlym ksztalcie i brak rekordu', async () => {
    const vault = new FakeVault();
    const c = new PiiVaultCanvasContent(vault);
    for (const bad of ['[]', 'null', '{"a":1}']) {
      const { id } = await vault.write('s', 'f', bad);
      await expect(c.get(id)).rejects.toThrow(/format/);
    }
    await expect(c.get(randomUUID())).rejects.toThrow();
  });
  it('PgCanvasStore na fake pool: tresc tylko w vaultcie, content_ref to uuid rekordu, edycja i konflikt', async () => {
    const vault = new FakeVault();
    const pool = new FakeCanvasPool();
    const store = new PgCanvasStore(pool, new PiiVaultCanvasContent(vault), clock);
    const created = await store.create('doc-1', { body: 'tajne' });
    const ref = pool.docs.get('doc-1')!.content_ref;
    expect(vault.rows.has(ref)).toBe(true);
    expect(JSON.stringify([...pool.docs.values()])).not.toContain('tajne');
    const edited = await store.edit('doc-1', { baseVersion: created.version, editor: 'u1', fields: { title: 'T' } });
    expect(edited.fields).toEqual({ body: 'tajne', title: 'T' });
    expect(pool.docs.get('doc-1')!.content_ref).not.toBe(ref);
    expect(vault.rows.size).toBe(2);
    await expect(store.edit('doc-1', { baseVersion: 1, editor: 'u2', fields: { body: 'inne' } })).rejects.toBeInstanceOf(CanvasConflictError);
    expect((await store.get('doc-1')).fields['title']).toBe('T');
  });
});
