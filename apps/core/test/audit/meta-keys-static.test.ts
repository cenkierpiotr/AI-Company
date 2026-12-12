// Statyczny strażnik: każdy literał klucza meta przekazywany do audit.append (apps/ i packages/, bez testów)
// musi być dozwolony przez isAllowedMetaKey (ALLOWED_META_KEYS lub `*_id`). Wcześniej błąd wychodził dopiero w runtime po zatwierdzeniu skutku (P1-G/P1-H).
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { isAllowedMetaKey, refHash, validateMeta } from '../../src/audit/meta.js';

const ROOT = resolve(import.meta.dirname, '../../../..');
const SKIP_DIRS = new Set(['node_modules', 'dist', 'test', 'tests', '__tests__', '.git', 'coverage']);

function listTs(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) {
      if (!SKIP_DIRS.has(name)) listTs(p, out);
    } else if (/\.ts$/.test(name) && !/\.(test|spec)\.ts$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

export interface MetaUse { file: string; line: number; keys: string[]; unresolved: boolean; dynamic: string[] }

// Nazwy funkcji dopisujących wpis audytu (wywołanie bezpośrednie lub przez obiekt/this).
const APPEND_NAMES: ReadonlySet<string> = new Set(['append', 'appendEntry']);

function keysOf(obj: ts.ObjectLiteralExpression, sf: ts.SourceFile): { keys: string[]; unresolved: boolean; dynamic: string[] } {
  const keys: string[] = [];
  const dynamic: string[] = [];
  let unresolved = false;
  for (const prop of obj.properties) {
    if (ts.isSpreadAssignment(prop)) {
      const r = resolveObject(prop.expression, sf);
      if (r) { const k = keysOf(r, sf); keys.push(...k.keys); dynamic.push(...k.dynamic); unresolved ||= k.unresolved; } else unresolved = true;
    } else if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      const n = prop.name;
      if (ts.isIdentifier(n) || ts.isStringLiteralLike(n)) keys.push(n.text);
      else if (ts.isComputedPropertyName(n)) {
        const e = n.expression;
        if (ts.isStringLiteralLike(e)) keys.push(e.text); // ['x'] i `x` bez podstawień to zwykły klucz stały
        else { dynamic.push(`[${e.getText()}]`); unresolved = true; } // szablon z ${}, konkatenacja, zmienna
      } else unresolved = true;
    } else unresolved = true;
  }
  return { keys, unresolved, dynamic };
}

// Rozwiązuje literał obiektu bezpośrednio albo przez `const x = {...}` w tym samym pliku.
function resolveObject(e: ts.Expression, sf: ts.SourceFile): ts.ObjectLiteralExpression | undefined {
  if (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isSatisfiesExpression(e)) return resolveObject(e.expression, sf);
  if (ts.isObjectLiteralExpression(e)) return e;
  if (ts.isIdentifier(e)) {
    let found: ts.ObjectLiteralExpression | undefined;
    const visit = (n: ts.Node): void => {
      if (ts.isVariableDeclaration(n) && ts.isIdentifier(n.name) && n.name.text === e.text && n.initializer) found ??= resolveObject(n.initializer, sf);
      ts.forEachChild(n, visit);
    };
    visit(sf);
    return found;
  }
  return undefined;
}

// Dla `this.<metoda>(...)`: indeks parametru metody-opakowania (dowolna nazwa, np. audit, record, emit), który trafia jako `meta` do `append/appendEntry({... meta ...})`.
// Brak takiej metody albo meta przekształcane po drodze => brak wpisu (wywołanie pomijane, nie zgadujemy).
function auditWrapperMetaIndex(sf: ts.SourceFile): Map<string, number> {
  const found = new Map<string, number>();
  const visit = (n: ts.Node): void => {
    if (ts.isMethodDeclaration(n) && ts.isIdentifier(n.name) && n.body) {
      const mname = n.name.text;
      let idx = -1;
      const params = n.parameters.map((p) => (ts.isIdentifier(p.name) ? p.name.text : ''));
      const inner = (m: ts.Node): void => {
        if (ts.isCallExpression(m) && ts.isPropertyAccessExpression(m.expression) && APPEND_NAMES.has(m.expression.name.text) && m.arguments[0] && ts.isObjectLiteralExpression(m.arguments[0])) {
          for (const pr of m.arguments[0].properties) {
            const isMeta = (ts.isPropertyAssignment(pr) || ts.isShorthandPropertyAssignment(pr)) && ts.isIdentifier(pr.name) && pr.name.text === 'meta';
            if (!isMeta) continue;
            const init = ts.isPropertyAssignment(pr) ? pr.initializer : pr.name;
            const direct = ts.isIdentifier(init) ? params.indexOf(init.text) : -1;
            if (direct >= 0) idx = direct;
            else if (ts.isObjectLiteralExpression(init)) {
              const sp = init.properties.find((q): q is ts.SpreadAssignment => ts.isSpreadAssignment(q) && ts.isIdentifier(q.expression));
              if (sp && ts.isIdentifier(sp.expression)) idx = params.indexOf(sp.expression.text);
            }
          }
        }
        ts.forEachChild(m, inner);
      };
      inner(n.body);
      if (idx >= 0) found.set(mname, idx);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return found;
}

export function collectMetaUses(files: string[]): MetaUse[] {
  const uses: MetaUse[] = [];
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    if (!/append\w*\(|audit\(/.test(text)) continue;
    const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const wrapperIdx = auditWrapperMetaIndex(sf);
    const visit = (n: ts.Node): void => {
      if (ts.isCallExpression(n)) {
        const callee = n.expression;
        const name = ts.isPropertyAccessExpression(callee) ? callee.name.text : ts.isIdentifier(callee) ? callee.text : '';
        let metaExpr: ts.Expression | undefined;
        if (APPEND_NAMES.has(name) && n.arguments[0]) {
          const entry = resolveObject(n.arguments[0], sf);
          const mp = entry?.properties.find((p): p is ts.PropertyAssignment => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === 'meta');
          const sh = entry?.properties.find((p) => ts.isShorthandPropertyAssignment(p) && p.name.text === 'meta');
          metaExpr = mp?.initializer ?? (sh && ts.isShorthandPropertyAssignment(sh) ? sh.name : undefined);
          // wpis audytu bez literału `meta` w obiekcie (np. append(entry)) jest pomijany
        } else if (ts.isPropertyAccessExpression(callee) && callee.expression.kind === ts.SyntaxKind.ThisKeyword && wrapperIdx.has(name) && n.arguments[wrapperIdx.get(name)!]) {
          metaExpr = n.arguments[wrapperIdx.get(name)!]; // metoda-opakowanie (np. `this.audit(...)`) przekazująca parametr jako meta
        }
        if (metaExpr) {
          const obj = resolveObject(metaExpr, sf);
          const line = sf.getLineAndCharacterOfPosition(n.getStart()).line + 1;
          if (obj) { const k = keysOf(obj, sf); uses.push({ file, line, keys: k.keys, unresolved: k.unresolved, dynamic: k.dynamic }); }
          else uses.push({ file, line, keys: [], unresolved: true, dynamic: [] });
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  return uses;
}

describe('klucze meta audytu (statyczny skan apps/ i packages/)', () => {
  const files = [...listTs(join(ROOT, 'apps')), ...listTs(join(ROOT, 'packages'))];
  const uses = collectMetaUses(files);

  it('skan znajduje wywołania audit.append z meta (sanity)', () => {
    expect(uses.length).toBeGreaterThan(50);
    expect(uses.some((u) => u.file.endsWith('control-plane/service.ts'))).toBe(true);
    expect(uses.some((u) => u.file.endsWith('src/index.ts') && u.keys.includes('reason_code'))).toBe(true);
  });

  // Dług P1-H (klasa błędu): moduły domenowe z kluczami meta jeszcze bez przeglądu PII. Baseline "plik|klucz" w meta-keys-baseline.json.
  // Test pada przy NOWYM niedozwolonym kluczu (poza baseline) oraz przy wpisie baseline, który już nie występuje (trzeba go usunąć).
  const baseline = new Set<string>(JSON.parse(readFileSync(join(import.meta.dirname, 'meta-keys-baseline.json'), 'utf8')) as string[]);
  const found = new Set(uses.flatMap((u) => u.keys.filter((k) => !isAllowedMetaKey(k)).map((k) => `${relative(ROOT, u.file)}|${k}`)));

  it('brak nowych kluczy meta spoza allowlisty (poza baseline długu)', () => {
    const fresh = [...found].filter((f) => !baseline.has(f)).sort();
    expect(fresh, `Klucze spoza allowlisty (użyj dozwolonych albo dopisz do audit/meta.ts po przeglądzie PII):\n${fresh.join('\n')}`).toEqual([]);
  });

  it('baseline nie zawiera nieaktualnych wpisów', () => {
    const stale = [...baseline].filter((f) => !found.has(f)).sort();
    expect(stale, `Usuń z meta-keys-baseline.json:\n${stale.join('\n')}`).toEqual([]);
  });

  it('klucze płaszczyzny sterowania i puli (P1-G/P1-H) są dozwolone, bez baseline', () => {
    const cp = [...found].filter((f) => f.includes('control-plane/') || f === 'apps/core/src/index.ts|process_name');
    expect(cp).toEqual([]);
  });

  it('brak dynamicznych kluczy meta (computed, szablony, konkatenacje)', () => {
    const dyn = uses.filter((u) => u.dynamic.length > 0).map((u) => `${relative(ROOT, u.file)}:${u.line} ${u.dynamic.join(',')}`);
    expect(dyn, `Klucze dynamiczne omijają allowlistę:\n${dyn.join('\n')}`).toEqual([]);
  });

  it('baseline długu jest pusty (zero kluczy spoza allowlisty)', () => {
    expect([...baseline]).toEqual([]);
  });

  it('validateMeta przyjmuje realne meta z modułów domenowych i hasha odwołań', () => {
    expect(() => validateMeta({ rate_id: 'r1', ref_hash: refHash('klient-1'), net_minor: 1200, lines: 3 })).not.toThrow();
    expect(() => validateMeta({ gate: 'g1', from: 'off', to: 'on' })).not.toThrow();
    expect(() => validateMeta({ id: 'u1', event: 'invoice.created', reason_code: 'HOST_NOT_ALLOWED' })).not.toThrow();
    expect(() => validateMeta({ ref_hash: refHash('a@b.pl') })).not.toThrow();
    expect(() => validateMeta({ employee_ref: 'x' })).toThrow();
    expect(refHash('a@b.pl')).toMatch(/^[0-9a-f]{16}$/);
  });

  it('wykrywa niedozwolony klucz (test samego skanera)', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'meta-scan-'));
    const f = join(dir, 'x.ts');
    writeFileSync(f, "declare const audit: any; const m = { process: 'x' }; audit.append({ action: 'a', meta: { agent_id: 'u', ...m, email: 'z' } });");
    const [u] = collectMetaUses([f]);
    expect(u?.keys.filter((k) => !isAllowedMetaKey(k))).toEqual(['process', 'email']);
  });

  it('skaner wykrywa klucze dynamiczne i wrappery o innej nazwie niż audit', async () => {
    const { mkdtempSync, writeFileSync } = await import('node:fs');
    const { tmpdir } = await import('node:os');
    const dir = mkdtempSync(join(tmpdir(), 'meta-scan-'));
    const f = join(dir, 'y.ts');
    writeFileSync(f, [
      'declare const a: any; declare const y: string;',
      "a.appendEntry({ action: 'a', meta: { ['x_' + y]: 1, [`k_${y}`]: 2, ['lit']: 3 } });",
      'class C { constructor(private a: any) {}',
      "  rec(m: Record<string, unknown>) { this.a.append({ action: 'a', meta: m }); }",
      "  run() { this.rec({ email: 'z', [y]: 1 }); } }",
    ].join('\n'));
    const uses = collectMetaUses([f]);
    expect(uses).toHaveLength(3); // bezpośrednie, append wewnątrz opakowania (meta: m, nierozwiązane), wywołanie opakowania
    const direct = uses[0];
    const wrapped = uses[2];
    expect(direct?.dynamic).toEqual(["['x_' + y]", '[`k_${y}`]']);
    expect(direct?.keys).toEqual(['lit']);
    expect(wrapped?.keys).toEqual(['email']);
    expect(wrapped?.dynamic).toEqual(['[y]']);
  });
});
