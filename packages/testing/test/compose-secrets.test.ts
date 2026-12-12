import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

// I-02: produkcyjny compose musi przekazywac do core zmienne wymagane przez apps/core (requireEnv).
const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const composePath = join(root, 'infra', 'compose', 'docker-compose.yml');
const REQUIRED = ['SECRETS_FILE', 'SECRETS_AGE_RECIPIENT', 'SECRETS_AGE_KEY_FILE'] as const;

type Service = { environment?: Record<string, string>; secrets?: string[]; volumes?: string[] };
type Compose = { services: Record<string, Service>; secrets?: Record<string, unknown>; volumes?: Record<string, unknown> };

const compose = parse(readFileSync(composePath, 'utf8')) as Compose;

describe('docker-compose.yml: sekrety age dla core', () => {
  const core = compose.services['core'];

  it('kod core wymaga wszystkich trzech zmiennych', () => {
    const src = readFileSync(join(root, 'apps', 'core', 'src', 'index.ts'), 'utf8');
    for (const v of REQUIRED) expect(src).toContain(`requireEnv('${v}')`);
  });

  it('core dostaje wszystkie wymagane zmienne SECRETS_*', () => {
    expect(core).toBeDefined();
    for (const v of REQUIRED) expect(core?.environment?.[v], v).toBeTruthy();
  });

  it('odbiorca age jest wymagany z .env (bez wartosci w repo)', () => {
    expect(core?.environment?.['SECRETS_AGE_RECIPIENT']).toMatch(/^\$\{SECRETS_AGE_RECIPIENT:\?/);
  });

  it('klucz skrotu telefonu jest wymagany z .env, a kod core wymusza go na produkcji', () => {
    expect(core?.environment?.['ACOS_PHONE_LOOKUP_KEY']).toMatch(/^\$\{ACOS_PHONE_LOOKUP_KEY:\?/);
    const src = readFileSync(join(root, 'apps', 'core', 'src', 'index.ts'), 'utf8');
    expect(src).toMatch(/NODE_ENV'\] === 'production'\) requireEnv\('ACOS_PHONE_LOOKUP_KEY'\)/);
    expect(readFileSync(join(root, 'infra', 'compose', '.env.example'), 'utf8')).toMatch(/^ACOS_PHONE_LOOKUP_KEY=/m);
    expect(readFileSync(join(root, 'infra', 'install', 'install.sh'), 'utf8')).toContain('ACOS_PHONE_LOOKUP_KEY=');
  });

  it('klucz age to Docker secret podpiety do core i zdefiniowany na gorze', () => {
    expect(core?.secrets).toContain('age_key');
    expect(compose.secrets?.['age_key']).toBeDefined();
    expect(core?.environment?.['SECRETS_AGE_KEY_FILE']).toBe('/run/secrets/age_key');
  });

  it('magazyn sekretow lezy na trwalym wolumenie', () => {
    const file = core?.environment?.['SECRETS_FILE'] ?? '';
    const mount = (core?.volumes ?? []).find((v) => file.startsWith(`${v.split(':')[1] ?? '\0'}/`));
    expect(mount, 'wolumen dla SECRETS_FILE').toBeDefined();
    expect(compose.volumes).toHaveProperty(mount?.split(':')[0] ?? '');
  });

  const hasDocker = spawnSync('docker', ['compose', 'version']).status === 0;
  it.skipIf(!hasDocker)('docker compose config (bez uruchamiania kontenerow) przechodzi', () => {
    const out = execFileSync(
      'docker',
      ['compose', '-f', composePath, '--profile', 'core', 'config', '--format', 'json'],
      {
        env: {
          PATH: process.env['PATH'] ?? '',
          POSTGRES_PASSWORD_FILE: '/dev/null',
          ACOS_DB_APP_USER: 'acos_app',
          NATS_CORE_PASSWORD_FILE: '/dev/null',
          NATS_WORKER_PASSWORD_FILE: '/dev/null',
          AGENT_SERVICE_TOKEN_FILE: '/dev/null',
          AGE_KEY_FILE: '/dev/null',
          SECRETS_AGE_RECIPIENT: ['age1', 'placeholder'].join('-'),
          ACOS_PHONE_LOOKUP_KEY: 'test-only-placeholder',
          AGENT_ID: '00000000-0000-4000-8000-000000000000',
        },
        encoding: 'utf8',
      },
    );
    const cfg = JSON.parse(out) as { services: { core: { environment: Record<string, string> } } };
    for (const v of REQUIRED) expect(cfg.services.core.environment[v], v).toBeTruthy();
  });
});
