import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(import.meta.dirname, '..', '..', '..');
const SDK = /from\s+['"](minio|@aws-sdk\/[^'"]+|aws-sdk)['"]|require\(['"](minio|aws-sdk)['"]\)/;

function walk(dir: string, out: string[]): string[] {
  for (const n of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', '.claude'].includes(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|mjs|js)$/.test(n)) out.push(p);
  }
  return out;
}

describe('zakaz importu SDK MinIO/S3 poza adapterem', () => {
  it('tylko packages/storage/src/minio-adapter.ts moze importowac klienta', () => {
    const offenders = [...walk(join(ROOT, 'packages'), []), ...walk(join(ROOT, 'apps'), [])]
      .filter((f) => SDK.test(readFileSync(f, 'utf8')))
      .map((f) => relative(ROOT, f).split(sep).join('/'))
      .filter((f) => f !== 'packages/storage/src/minio-adapter.ts' && !f.endsWith('no-minio-outside-adapter.test.ts'));
    expect(offenders).toEqual([]);
  });
});
