import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const root = resolve(import.meta.dirname, '../..');
const docs = [
  'docs/security/README.md',
  'docs/security/audit-scope.md',
  'docs/security/threat-model.md',
  'docs/security/control-map.md',
  'docs/security/audit-checklist.md',
  'docs/security/remediation-template.md',
  'docs/compliance/audit-scope.md',
];
const EM_DASH = String.fromCharCode(0x2014);

// M6-T01: pakiet dowodowy dla audytora zewnetrznego.
describe('pakiet audytu M6-T01', () => {
  it.each(docs)('%s istnieje, bez em-dash i bez sekretow', (p) => {
    const t = readFileSync(resolve(root, p), 'utf8');
    expect(t.length).toBeGreaterThan(300);
    expect(t).not.toContain(EM_DASH);
    expect(t).not.toMatch(/(api[_-]?key|password|haslo|secret|token)\s*[:=]\s*[A-Za-z0-9+/]{12,}/i);
    expect(t).not.toMatch(/\b(ghp|sk|xox[bp])[_-][A-Za-z0-9]{16,}/);
  });

  it('kazda sciezka z mapy kontroli istnieje', () => {
    const t = readFileSync(resolve(root, 'docs/security/control-map.md'), 'utf8');
    const paths = [...t.matchAll(/`([A-Za-z0-9_.@/-]+\/[A-Za-z0-9_.@/-]*)`/g)]
      .map((m) => m[1] as string)
      .filter((p) => /^(apps|packages|infra|scripts|docs|tests)\//.test(p));
    expect(paths.length).toBeGreaterThan(50);
    const missing = paths.filter((p) => !existsSync(resolve(root, p)));
    expect(missing).toEqual([]);
  });

  it('mapa kontroli ma stala liczbe kolumn w wierszach tabeli', () => {
    const t = readFileSync(resolve(root, 'docs/security/control-map.md'), 'utf8');
    const rows = t.split('\n').filter((l) => /^\| \d+ \|/.test(l));
    expect(rows.length).toBeGreaterThanOrEqual(20);
    for (const r of rows) expect(r.split('|').length).toBe(7);
  });

  it('collect-evidence.sh buduje paczke poza repo i odmawia katalogu w repo', () => {
    const script = resolve(root, 'scripts/security/collect-evidence.sh');
    expect(statSync(script).mode & 0o111).not.toBe(0);
    const base = mkdtempSync(join(tmpdir(), 'acos-evidence-'));
    try {
      const out = join(base, 'pack');
      execFileSync('bash', [script, out], { cwd: root, stdio: 'pipe' });
      const files = readdirSync(out);
      for (const f of ['MANIFEST.sha256', 'repo.txt', 'migrations.txt', 'tests.txt', 'static-checks.txt']) {
        expect(files).toContain(f);
      }
      expect(existsSync(join(out, 'docs/security/threat-model.md'))).toBe(true);
      expect(() => execFileSync('bash', [script, join(root, 'tmp-evidence-forbidden')], { cwd: root, stdio: 'pipe' })).toThrow();
      expect(existsSync(join(root, 'tmp-evidence-forbidden'))).toBe(false);
    } finally {
      rmSync(base, { recursive: true, force: true });
    }
  }, 180000);
});
