import { describe, expect, it } from 'vitest';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Zadanie 4: trzy tozsamosci age + podpisany manifest kopii (age-rotate.sh, lib-backup-keys.sh).
const OPS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'infra', 'ops');
const hasTools = spawnSync('sh', ['-c', 'command -v age && command -v age-keygen && command -v openssl']).status === 0;
const sh = (script: string, env: Record<string, string> = {}) =>
  spawnSync('bash', ['-c', script], { env: { ...process.env, ...env }, encoding: 'utf8' });

describe.skipIf(!hasTools)('kopie: tozsamosci age i podpis manifestu', () => {
  const dir = mkdtempSync(join(tmpdir(), 'acos-bk-'));
  const sec = join(dir, 'sec');
  execFileSync('mkdir', ['-p', sec]);
  execFileSync('bash', [join(OPS, 'age-rotate.sh'), sec]);
  const env = Object.fromEntries(
    readFileSync(join(sec, 'backup-keys.env.new'), 'utf8').split('\n').filter((l) => /^[A-Z_]+=/.test(l)).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]),
  ) as Record<string, string>;

  it('rotacja tworzy trzy rozne klucze i jest idempotentna', () => {
    const pubs = ['KEYS', 'DB', 'BLOBS'].map((x) => env[`AGE_RECIPIENT_${x}`]);
    expect(new Set(pubs).size).toBe(3);
    execFileSync('bash', [join(OPS, 'age-rotate.sh'), sec]);
    expect(readFileSync(join(sec, 'age.pub.db'), 'utf8').trim()).toBe(env['AGE_RECIPIENT_DB']);
  });

  it('plik zaszyfrowany kluczem db nie odszyfrowuje sie tozsamoscia keys', () => {
    const plain = join(dir, 'p.txt'); writeFileSync(plain, 'tajne');
    const r = sh(`. ${OPS}/lib-backup-keys.sh; age -r "$(recipient_for db)" -o ${dir}/p.age ${plain}
      age -d -i "$(identity_for db)" ${dir}/p.age; echo "--"; age -d -i "$(identity_for keys)" ${dir}/p.age`, env);
    expect(r.stdout).toContain('tajne');
    expect(r.status).not.toBe(0);
  });

  it('manifest: poprawny przechodzi, podmiana pliku i brak podpisu daja kod 9', () => {
    const b = join(dir, 'b'); execFileSync('mkdir', ['-p', b]);
    writeFileSync(join(b, 'db-D.dump'), 'dump'); writeFileSync(join(b, 'counts-D.tsv'), 'a\t1');
    const run = () => sh(`. ${OPS}/lib-backup-keys.sh; manifest_verify ${b} D`, env).status;
    expect(sh(`. ${OPS}/lib-backup-keys.sh; manifest_write ${b} D db-D.dump counts-D.tsv`, env).status).toBe(0);
    expect(run()).toBe(0);
    writeFileSync(join(b, 'db-D.dump'), 'podmieniony');
    expect(run()).toBe(9);
    execFileSync('rm', [join(b, 'MANIFEST-D.sha256.sig')]);
    expect(run()).toBe(9);
  });

  it('bez BACKUP_SIGN_PUB weryfikacja jest pomijana (zgodnosc wsteczna)', () => {
    const r = sh(`. ${OPS}/lib-backup-keys.sh; manifest_verify /nonexistent D`, { ...env, BACKUP_SIGN_PUB: '' });
    expect(r.status).toBe(0);
  });
});
