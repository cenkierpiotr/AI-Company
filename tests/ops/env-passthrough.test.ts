import { describe, expect, it } from 'vitest';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// Audyt 2026-12-07 (BLOKER 4): zmienne czytane w kodzie musza byc udokumentowane i dostarczalne przez compose
// (blok environment, app-defaults.env albo szablon app.env.example). Nowa zmienna w kodzie bez tego psuje test.
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p: string): string => readFileSync(join(ROOT, p), 'utf8');

function walk(dir: string, out: string[] = []): string[] {
  for (const e of readdirSync(dir)) {
    if (e === 'node_modules' || e === 'dist' || e === '.next' || e === 'test' || e === '__tests__') continue;
    const full = join(dir, e);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(e) && !/\.(test|int\.test|e2e)\.tsx?$/.test(e) && !e.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

function codeVars(): Map<string, string> {
  const found = new Map<string, string>();
  const re = /(?:process\.env|\benv|\be)\[['"]([A-Z][A-Z0-9_]{2,})['"]\]|process\.env\.([A-Z][A-Z0-9_]+)/g;
  const roots = [
    ...readdirSync(join(ROOT, 'apps')).map((a) => `apps/${a}/src`),
    ...readdirSync(join(ROOT, 'packages')).map((a) => `packages/${a}/src`),
  ];
  for (const r of roots) {
    if (!existsSync(join(ROOT, r))) continue;
    for (const f of walk(join(ROOT, r))) {
      for (const m of readFileSync(f, 'utf8').matchAll(re)) {
        const name = m[1] ?? m[2];
        if (name && !found.has(name)) found.set(name, relative(ROOT, f));
      }
    }
  }
  return found;
}

// Zmienne ustawiane przez obraz/platforme albo czytane tylko w narzedziach dev/chaos/CLI admina (nie konfiguracja runtime).
const NOT_OPERATOR_CONFIG = new Set([
  'NODE_ENV', 'PATH', 'HOME', 'PORT', 'WEB_DIR',
  'CHAOS_KSEF_INVOICES', 'CHAOS_KSEF_STEP_MS', 'ACOS_CHAOS_SYNTHETIC',
  'DATABASE_URL', 'ACOS_DB_ADMIN_URL', 'ACOS_BOOTSTRAP_ADMIN_PASSWORD_FILE',
]);

function composeEnvKeys(): Set<string> {
  const keys = new Set<string>();
  for (const m of read('infra/compose/docker-compose.yml').matchAll(/^\s{6}([A-Z][A-Z0-9_]+):/gm)) keys.add(m[1] as string);
  return keys;
}

function envFileKeys(p: string): Set<string> {
  const keys = new Set<string>();
  for (const m of read(p).matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)) keys.add(m[1] as string);
  return keys;
}

describe('zmienne srodowiskowe: kod, compose, dokumentacja', () => {
  const vars = codeVars();
  const docs = read('docs/operator/zmienne-srodowiskowe.md');
  const compose = composeEnvKeys();
  const defaults = envFileKeys('infra/compose/app-defaults.env');
  const template = envFileKeys('infra/compose/app.env.example');

  it('skaner znajduje zmienne (straznik przed pustym wynikiem)', () => {
    expect(vars.size).toBeGreaterThan(150);
  });

  it('kazda zmienna czytana w kodzie jest udokumentowana w backtickach', () => {
    const missing = [...vars.keys()].filter((v) => !docs.includes(`\`${v}\``));
    expect(missing, `brak w docs/operator/zmienne-srodowiskowe.md: ${missing.join(', ')}`).toEqual([]);
  });

  it('kazda zmienna konfiguracyjna da sie dostarczyc przez compose (environment, app-defaults.env lub app.env.example)', () => {
    const unreachable = [...vars.entries()]
      .filter(([v]) => !NOT_OPERATOR_CONFIG.has(v) && !compose.has(v) && !defaults.has(v) && !template.has(v))
      .map(([v, f]) => `${v} (${f})`);
    expect(unreachable, `nieprzekazywane przez compose: ${unreachable.join(', ')}`).toEqual([]);
  });

  it('zmienne z bloku environment nie wystepuja w szablonie app.env.example (nic nie wygrywa po cichu)', () => {
    const tplKeys = new Set(
      [...read('infra/compose/app.env.example').matchAll(/^#?\s?([A-Z][A-Z0-9_]+)=/gm)].map((m) => m[1] as string),
    );
    const shadowed = [...compose].filter((k) => tplKeys.has(k));
    expect(shadowed, `nadpisuja app.env mimo wpisu w szablonie: ${shadowed.join(', ')}`).toEqual([]);
  });

  it('flagi *_ENABLED i parametry modulow mieszkaja w app-defaults.env, nie w bloku environment core', () => {
    const inEnv = [...compose].filter((k) => /_ENABLED$/.test(k) && !k.startsWith('REGRESSION'));
    expect(inEnv, `flagi w environment: ${inEnv.join(', ')}`).toEqual([]);
    expect(defaults.has('HR_ENABLED')).toBe(true);
  });

  it('zmienne produkcyjnie istotne sa jawnie obecne (ujawnienie AI, SMTP, MinIO, SSRF, LLM, flagi)', () => {
    const all = new Set([...compose, ...defaults, ...template]);
    for (const v of [
      'ACOS_AI_DISCLOSURE_ENABLED', 'SMTP_HOST', 'SMTP_PASS', 'MINIO_ENDPOINT', 'MINIO_SECRET_KEY',
      'ACOS_OUTBOUND_ALLOWED_HOSTS', 'ACOS_OUTBOUND_GUARD', 'ACOS_LLM_PROVIDER', 'ACOS_LLM_ALLOW_FAKE',
      'ACOS_PROCESS_CONSUMER_ENABLED', 'ACOS_ERASURE_REGISTRY_ENABLED', 'OMNIUS_BASE_URL',
      'ACOS_PERSISTENT_STORES', 'ACOS_DB_APP_USER',
    ]) {
      expect(all.has(v), v).toBe(true);
    }
  });

  it('app-defaults.env ustawia dostawce fake, ale NIE daje zgody ACOS_LLM_ALLOW_FAKE (fail-closed) i nie zawiera sekretow', () => {
    const d = read('infra/compose/app-defaults.env');
    expect(d).toMatch(/^ACOS_LLM_PROVIDER=fake$/m);
    expect(d).not.toMatch(/^ACOS_LLM_ALLOW_FAKE=/m);
    expect(d).not.toMatch(/(KEY|PASS|SECRET|TOKEN)=\S/);
  });
});

describe('compose: sekret superusera, trwale magazyny, NATS', () => {
  const compose = read('infra/compose/docker-compose.yml');
  const block = (name: string): string => {
    const m = compose.match(new RegExp(`^  ${name}:\\n([\\s\\S]*?)(?=^  [a-z][a-z-]*:\\n|^networks:)`, 'm'));
    expect(m, `brak serwisu ${name}`).not.toBeNull();
    return m?.[1] ?? '';
  };

  it.each(['core', 'agent-worker'])('%s nie dostaje sekretu superusera i czyta app.env', (svc) => {
    const b = block(svc);
    expect(b).not.toMatch(/\/run\/secrets\/postgres_password/);
    expect(b).not.toMatch(/secrets:\s*\[[^\]]*postgres_password/);
    if (svc === 'core') {
      expect(b).toMatch(/ACOS_DB_APP_USER: \$\{ACOS_DB_APP_USER:\?/);
      expect(b).toMatch(/<<: \[\*common, \*app-env\]/);
    } else {
      // P1-A: worker ma osobny login, osobne haslo i waski worker.env, bez app.env i hasla app_rw.
      expect(b).not.toMatch(/^\s+ACOS_DB_APP_USER:/m);
      expect(b).not.toMatch(/\/run\/secrets\/acos_app_password/);
      expect(b).toMatch(/<<: \[\*common, \*worker-env\]/);
    }
  });

  it('sekret superusera tylko w migrate i postgres', () => {
    expect(block('migrate')).toMatch(/secrets: \[postgres_password/);
    expect(block('postgres')).toMatch(/secrets: \[postgres_password\]/);
  });

  it('core wymusza nie-superusera i trwale magazyny', () => {
    const b = block('core');
    expect(b).toMatch(/ACOS_DB_REQUIRE_NONSUPERUSER: \$\{ACOS_DB_REQUIRE_NONSUPERUSER:-1\}/);
    expect(b).toMatch(/ACOS_PERSISTENT_STORES: "1"/);
  });

  it('NATS: konta per usluga (core i agent-worker osobno), serwer z nats.users.conf, bez wspolnego tokenu', () => {
    const core = block('core');
    const worker = block('agent-worker');
    expect(core).toMatch(/NATS_USER: core\b/);
    expect(core).toMatch(/NATS_PASSWORD_FILE: \/run\/secrets\/nats_core_password/);
    expect(worker).toMatch(/NATS_USER: agent-worker\b/);
    expect(worker).toMatch(/NATS_PASSWORD_FILE: \/run\/secrets\/nats_worker_password/);
    for (const b of [core, worker]) expect(b).not.toMatch(/NATS_TOKEN_FILE|nats_token/);
    expect(core).not.toMatch(/nats_worker_password,|\bnats_worker_password\]/);
    expect(worker).not.toMatch(/secrets:\s*\[[^\]]*nats_core_password/);
    const n = block('nats');
    expect(n).toMatch(/nats\.users\.conf:\/etc\/nats\/nats\.conf/);
    expect(n).toMatch(/NATS_CORE_PASSWORD=.*NATS_WORKER_PASSWORD=/);
  });

  it('NATS nie wystawia portu na host', () => {
    expect(block('nats')).not.toMatch(/^\s+ports:/m);
  });
});
