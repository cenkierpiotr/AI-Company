import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { CONNECTOR_FLAGS, MODULE_FLAGS } from '../../src/module-flags.js';

// Pada, gdy kod core/mcp-server czyta zmienną ENV nieopisaną w docs/operator/zmienne-srodowiskowe.md.
const ROOT = resolve(__dirname, '../../../..');
const DOC = readFileSync(join(ROOT, 'docs/operator/zmienne-srodowiskowe.md'), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts') && !p.endsWith('.test.ts')) out.push(p);
  }
  return out;
}

const NAME = /(?:process\.env|\benv)(?:\.([A-Z][A-Z0-9_]{2,})|\[\s*['"]([A-Z][A-Z0-9_]{2,})['"]\s*\])/g;

function usedVars(): Set<string> {
  const used = new Set<string>();
  for (const base of ['apps/core/src', 'apps/mcp-server/src']) {
    for (const f of walk(join(ROOT, base))) {
      for (const m of readFileSync(f, 'utf8').matchAll(NAME)) used.add((m[1] ?? m[2]) as string);
    }
  }
  return used;
}

describe('zmienne ENV są opisane w dokumentacji operatora', () => {
  it('każda zmienna z kodu ma wpis w zmienne-srodowiskowe.md', () => {
    const missing = [...usedVars()].filter((v) => !DOC.includes(`\`${v}\``)).sort();
    expect(missing, `Nieopisane zmienne ENV: ${missing.join(', ')}`).toEqual([]);
  });

  it('każda flaga i alias z module-flags.ts jest opisana', () => {
    const names = MODULE_FLAGS.flatMap((m) => [m.flag, ...m.aliases]);
    const missing = names.filter((v) => !DOC.includes(`\`${v}\``));
    expect(missing).toEqual([]);
  });

  it('compose i staging zawierają flagi z module-flags.ts', () => {
    // Podstawowy compose: flagi w app-defaults.env (env_file; app.env nadpisuje). Staging: nadal w bloku environment.
    for (const [f, sep] of [
      ['infra/compose/app-defaults.env', '='],
      ['infra/compose/docker-compose.staging.yml', ': '],
    ] as const) {
      const c = readFileSync(join(ROOT, f), 'utf8');
      const missing = MODULE_FLAGS.map((m) => m.flag).filter((v) => !c.includes(`${v}${sep}`));
      expect(missing, f).toEqual([]);
    }
  });

  it('flagi konektorow IN/OUT sa opisane, w compose i w staging (domyslnie 0)', () => {
    const names = [...CONNECTOR_FLAGS, 'ACOS_WEBHOOKS_IN_ENABLED'];
    expect(names.filter((v) => !DOC.includes(`\`${v}\``))).toEqual([]);
    for (const [f, sep] of [
      ['infra/compose/app-defaults.env', '=0'],
      ['infra/compose/docker-compose.staging.yml', ':-0}'],
    ] as const) {
      const c = readFileSync(join(ROOT, f), 'utf8');
      expect(names.filter((v) => !c.includes(v) || !c.includes(sep)), f).toEqual([]);
    }
  });
});
