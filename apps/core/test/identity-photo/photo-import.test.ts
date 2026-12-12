import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { importPhotos, parseManifest, planAssignments, type ImportFs, type ManifestEntry } from '../../src/identity-photo/import.js';
import { InMemoryPhotoStore } from '../../src/identity-photo/store.js';

const manifest: ManifestEntry[] = [
  { id: 'p0001', gender: 'K', age: 22 },
  { id: 'p0002', gender: 'M', age: 30 },
  { id: 'p0003', gender: 'K', age: 40 },
  { id: 'p0004', gender: 'M', age: 50 },
];

function fakeFs(files: Record<string, Buffer>) {
  const copied: Record<string, string> = {};
  const fs: ImportFs = {
    async readFile(p) {
      const b = files[p];
      if (!b) throw new Error('ENOENT');
      return b;
    },
    async copyIn(_src, destRel, sha) {
      const was = copied[destRel] === sha;
      copied[destRel] = sha;
      return !was;
    },
  };
  return { fs, copied };
}
const allFiles = () => Object.fromEntries(manifest.map((m) => [`/ph/${m.id}.jpg`, Buffer.from(`img-${m.id}`)]));

describe('photo import', () => {
  it('parseManifest sortuje i waliduje', () => {
    expect(parseManifest([{ id: 'p0002', gender: 'M', age: 1 }, { id: 'p0001', gender: 'K', age: 2 }]).map((m) => m.id)).toEqual(['p0001', 'p0002']);
    expect(() => parseManifest([{ id: 'x', gender: 'K' }])).toThrow();
    expect(() => parseManifest([{ id: 'p0001', gender: 'Z' }])).toThrow();
  });

  it('mapowanie: zgodnosc plci, potem kolejnosc; pomija tozsamosci ze zdjeciem', () => {
    const m = planAssignments(
      [
        { id: 'i1', gender: 'M', hasPhoto: false },
        { id: 'i2', hasPhoto: false },
        { id: 'i3', gender: 'K', hasPhoto: false },
        { id: 'i4', hasPhoto: true },
      ],
      manifest,
    );
    expect(m.get('p0002')).toBe('i1');
    expect(m.get('p0001')).toBe('i2');
    expect(m.get('p0003')).toBe('i3');
    expect(m.size).toBe(3);
  });

  it('brak zdjec danej plci: bierze pierwsze wolne', () => {
    const m = planAssignments([{ id: 'i1', gender: 'K', hasPhoto: false }, { id: 'i2', gender: 'K', hasPhoto: false }, { id: 'i3', gender: 'K', hasPhoto: false }], manifest);
    expect([...m.values()]).toEqual(['i1', 'i2', 'i3']);
    expect(m.get('p0002')).toBe('i3');
  });

  it('import: ready z hashem, nadmiar w puli, idempotentny', async () => {
    const store = new InMemoryPhotoStore();
    const { fs, copied } = fakeFs(allFiles());
    const ids = [{ id: 'i1', hasPhoto: false }, { id: 'i2', hasPhoto: false }];
    const r1 = await importPhotos({ store, fs, photosDir: '/ph' }, manifest, ids);
    expect(r1).toMatchObject({ assigned: 2, pool: 2, alreadyImported: 0 });
    const rec = await store.get('import-p0001');
    expect(rec).toMatchObject({ status: 'ready', identityId: 'i1', assetRef: 'agents/p0001.jpg', aiLabel: 'ai_generated' });
    expect(rec?.assetSha256).toBe(createHash('sha256').update('img-p0001').digest('hex'));
    expect(copied['agents/p0001.jpg']).toBe(rec?.assetSha256);
    const r2 = await importPhotos({ store, fs, photosDir: '/ph' }, manifest, [{ id: 'i1', hasPhoto: true }, { id: 'i2', hasPhoto: true }, { id: 'i3', hasPhoto: false }]);
    expect(r2).toMatchObject({ assigned: 1, alreadyImported: 2, pool: 1 });
    expect((await store.get('import-p0003'))?.identityId).toBe('i3');
  });

  it('brak pliku zdjecia nie przerywa importu', async () => {
    const files = allFiles();
    delete files['/ph/p0001.jpg'];
    const store = new InMemoryPhotoStore();
    const r = await importPhotos({ store, fs: fakeFs(files).fs, photosDir: '/ph' }, manifest, [{ id: 'i1', hasPhoto: false }]);
    expect(r.missingFile).toBe(1);
    expect(await store.get('import-p0001')).toBeUndefined();
  });
});
