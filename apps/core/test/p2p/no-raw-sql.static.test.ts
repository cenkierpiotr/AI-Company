import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

// M3-T09: statyczny dowod, ze agent-worker i manifesty nie siegaja po surowy SQL ani `execute_safe_sql`.
// Skan AST (komentarze sa pomijane, liczy sie kod: identyfikatory i literaly tekstowe).

const ROOT = resolve(__dirname, '../../../..');
const SQL_LITERAL = /\b(select\s+[\s\S]+?\s+from|insert\s+into|update\s+\w+\s+set|delete\s+from|drop\s+table|alter\s+table|create\s+table)\b/i;

function walk(dir: string, accept: (f: string) => boolean): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === 'dist') continue;
    const p = join(dir, e);
    if (statSync(p).isDirectory()) out.push(...walk(p, accept));
    else if (accept(p)) out.push(p);
  }
  return out;
}

function scanSource(file: string, text: string): string[] {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const hits: string[] = [];
  const visit = (n: ts.Node): void => {
    if (ts.isIdentifier(n) && /execute_safe_sql|executeSafeSql/i.test(n.text)) hits.push(`${file}: identyfikator ${n.text}`);
    if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n) || ts.isTemplateHead(n) || ts.isTemplateMiddle(n) || ts.isTemplateTail(n)) {
      if (/execute_safe_sql/i.test(n.text)) hits.push(`${file}: literal execute_safe_sql`);
      else if (SQL_LITERAL.test(n.text)) hits.push(`${file}: surowy SQL w literale`);
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return hits;
}

describe('brak surowego SQL (statycznie)', () => {
  it('skaner wykrywa execute_safe_sql i surowy SQL w kodzie (sanity)', () => {
    expect(scanSource('x.ts', `const t = 'execute_safe_sql';`)).toHaveLength(1);
    expect(scanSource('x.ts', 'const q = `SELECT id FROM invoices WHERE id = 1`;')).toHaveLength(1);
    expect(scanSource('x.ts', `// execute_safe_sql w komentarzu\nconst ok = 1;`)).toHaveLength(0);
  });

  it('apps/agent-worker/src nie zawiera execute_safe_sql ani surowego SQL', () => {
    const files = walk(join(ROOT, 'apps/agent-worker/src'), (f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    // Infrastruktura workera (kolejka zadan) ma wlasny SQL poza narzedziami agenta; reszta nie moze go miec.
    const INFRA = new Set(['main.ts', 'task-store.ts', 'dpa-registry.ts']);
    const hits = files.flatMap((f) =>
      scanSource(f, readFileSync(f, 'utf8')).filter((h) => !(INFRA.has(f.split('/').pop() ?? '') && h.endsWith('surowy SQL w literale'))),
    );
    expect(hits).toEqual([]);
  });

  it('manifesty agentow P2P i procesu nie wymieniaja execute_safe_sql ani surowego SQL', () => {
    const dirs = [join(ROOT, 'agents/p2p'), join(ROOT, 'processes')];
    const files = dirs.flatMap((d) => walk(d, (f) => /\.ya?ml$/.test(f)));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const t = readFileSync(f, 'utf8');
      expect(t, f).not.toMatch(/execute_safe_sql|raw_sql|run_sql/i);
      expect(t, f).not.toMatch(SQL_LITERAL);
    }
  });
});
