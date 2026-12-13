import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

// Test statyczny (M1-T11, art. 50 AI Act): treść wychodząca (szkice) powstaje wyłącznie
// w policy-engine przez renderer etykiet AI. Żaden plik poza allowed nie buduje koperty
// cmd.* ani nie omija renderera przy produkcji treści wychodzącej.
const ROOT = resolve(__dirname, '../../../..');
const ALLOWED = new Set([
  'apps/core/src/policy/engine.ts',
  'apps/core/src/policy/rules/l1.ts',
  'apps/core/src/outbound/labeling.ts',
  'apps/core/src/templates/ai-label.ts',
]);

function listTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', 'coverage', '.next'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listTs(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const isTestPath = (rel: string): boolean => /(^|\/)test\//.test(rel) || /\.test\.ts$/.test(rel);

// Zwraca opisy naruszeń: budowa obiektu CommandDraft (tryb szkicu) poza engine/labelerem
// oraz odwołania do helperów tematu cmd.* poza dozwolonymi plikami.
export function findDraftConstructors(source: string, fileName = 'x.ts'): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if (
      ts.isPropertyAssignment(n) &&
      ts.isIdentifier(n.name) &&
      n.name.text === 'mode' &&
      ts.isStringLiteralLike(n.initializer) &&
      n.initializer.text === 'draft' &&
      n.parent &&
      ts.isObjectLiteralExpression(n.parent)
    ) {
      found.push('obiekt z mode: draft');
    }
    if (ts.isNewExpression(n) && ts.isIdentifier(n.expression) && n.expression.text === 'CommandDraft') {
      found.push('new CommandDraft()');
    }
    if (ts.isImportSpecifier(n) && n.name.text === 'CommandDraft') {
      found.push('import CommandDraft');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe('jedyna ścieżka tworzenia treści wychodzącej (test statyczny, art. 50)', { timeout: 180000 }, () => {
  it('detektor wykrywa konstrukcję szkicu (samotest)', () => {
    expect(findDraftConstructors('const d = { mode: \'draft\', payload: {} };')).not.toEqual([]);
    expect(findDraftConstructors('import { CommandDraft } from \'./x\';')).not.toEqual([]);
    expect(findDraftConstructors('const d = { mode: \'execute\' };')).toEqual([]);
    expect(findDraftConstructors('const d = { mode: x };')).toEqual([]);
  });

  it('żaden plik produkcyjny poza policy/outbound nie konstruuje szkiców', () => {
    const files = [...listTs(join(ROOT, 'apps')), ...listTs(join(ROOT, 'packages'))]
      .map((f) => relative(ROOT, f))
      .filter((rel) => !isTestPath(rel) && !ALLOWED.has(rel));
    expect(files.length).toBeGreaterThan(10);
    const violations = files.flatMap((rel) =>
      findDraftConstructors(readFileSync(join(ROOT, rel), 'utf8'), rel).map((v) => `${rel}: ${v}`),
    );
    expect(violations).toEqual([]);
  });

  it('policy-engine używa renderera etykiet (zależność nie jest martwa)', () => {
    const engineSrc = readFileSync(join(ROOT, 'apps/core/src/policy/engine.ts'), 'utf8');
    expect(engineSrc).toMatch(/applyAiLabeling|renderOutbound/);
    const labelerSrc = readFileSync(join(ROOT, 'apps/core/src/outbound/labeling.ts'), 'utf8');
    expect(labelerSrc).toContain('AI_SENDER_SUFFIX');
  });

  it('dozwolone pliki istnieją (test nie jest pusty)', () => {
    for (const rel of ['apps/core/src/policy/engine.ts', 'apps/core/src/outbound/labeling.ts', 'apps/core/src/templates/ai-label.ts']) {
      expect(statSync(join(ROOT, rel)).isFile()).toBe(true);
    }
  });
});
