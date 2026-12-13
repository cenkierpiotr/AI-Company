import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import ts from 'typescript';

// Test statyczny (ADR-0007): effective_autonomy zmienia wyłącznie admin-set.ts (w górę, ręcznie)
// i degrade.ts (tylko w dół). Skan AST zamiast ts-morph (niedostępny offline).
const ROOT = resolve(__dirname, '../../../..');
const ALLOWED = new Set(['apps/core/src/policy/admin-set.ts', 'apps/core/src/policy/degrade.ts']);

function listTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (['node_modules', 'dist', '.git', 'coverage'].includes(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) listTs(p, out);
    else if (name.endsWith('.ts') && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

const isTestPath = (rel: string): boolean => /(^|\/)test\//.test(rel) || /\.test\.ts$/.test(rel);

const WRITE_SQL = /\b(UPDATE|INSERT)\b/i;
const FIELD = /effective_?autonomy/i;

// Zwraca opisy naruszeń: przypisania do pola oraz SQL zapisujący kolumnę.
export function findWrites(source: string, fileName = 'x.ts'): string[] {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true);
  const found: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isBinaryExpression(n) && n.operatorToken.kind >= ts.SyntaxKind.FirstAssignment && n.operatorToken.kind <= ts.SyntaxKind.LastAssignment) {
      const l = n.left;
      if (ts.isPropertyAccessExpression(l) && FIELD.test(l.name.text)) found.push(`przypisanie .${l.name.text}`);
      if (ts.isElementAccessExpression(l) && ts.isStringLiteralLike(l.argumentExpression) && FIELD.test(l.argumentExpression.text)) {
        found.push(`przypisanie [${l.argumentExpression.text}]`);
      }
    }
    if (ts.isPropertyAssignment(n) || ts.isShorthandPropertyAssignment(n)) {
      // Literał obiektu z polem effective_autonomy nie jest zapisem sam w sobie.
    }
    if (ts.isStringLiteralLike(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateExpression(n)) {
      const text = ts.isTemplateExpression(n) ? n.getText(sf) : n.text;
      if (FIELD.test(text) && WRITE_SQL.test(text)) found.push('SQL zapisujący effective_autonomy');
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

describe('brak automatycznego awansu autonomii (test statyczny)', { timeout: 180000 }, () => {
  it('detektor wykrywa przypisania i SQL (samotest)', () => {
    expect(findWrites('row.effectiveAutonomy = 3;')).not.toEqual([]);
    expect(findWrites("row['effective_autonomy'] = 3;")).not.toEqual([]);
    expect(findWrites('const q = `UPDATE policies SET effective_autonomy = $1`;')).not.toEqual([]);
    expect(findWrites("db.query('INSERT INTO policies (effective_autonomy) VALUES (1)')")).not.toEqual([]);
    expect(findWrites('x.effectiveAutonomy += 1;')).not.toEqual([]);
  });

  it('detektor ignoruje odczyty', () => {
    expect(findWrites('const a = row.effectiveAutonomy; const q = "SELECT effective_autonomy FROM policies";')).toEqual([]);
  });

  it('żaden plik poza admin-set.ts i degrade.ts nie zapisuje effective_autonomy', () => {
    const files = [...listTs(join(ROOT, 'apps')), ...listTs(join(ROOT, 'packages'))]
      .map((f) => relative(ROOT, f))
      .filter((rel) => !isTestPath(rel) && !ALLOWED.has(rel));
    expect(files.length).toBeGreaterThan(10);
    const violations = files.flatMap((rel) =>
      findWrites(readFileSync(join(ROOT, rel), 'utf8'), rel).map((v) => `${rel}: ${v}`),
    );
    expect(violations).toEqual([]);
  });

  it('dozwolone pliki istnieją i zapisują kolumnę (test nie jest pusty)', () => {
    for (const rel of ALLOWED) {
      const src = readFileSync(join(ROOT, rel), 'utf8');
      expect(findWrites(src, rel).length).toBeGreaterThan(0);
    }
  });
});
