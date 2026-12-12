import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { provisionAppLogin } from '../src/roles.js';

const mig = readFileSync(new URL('../migrations/0570_app_worker_role.sql', import.meta.url), 'utf8');

describe('rola app_worker (audyt v3, P1-3)', () => {
  it('migracja nie daje workerowi zapisu do processors ani INSERT na tasks', () => {
    const grants = mig.split('\n').filter((l) => /^GRANT/i.test(l));
    for (const g of grants) {
      const writes = /\b(INSERT|UPDATE|DELETE|ALL)\b/i.test(g);
      if (writes) expect(g).toMatch(/ON tasks TO app_worker/);
      if (writes) expect(g).not.toMatch(/INSERT|DELETE|ALL/i);
    }
    expect(grants.join('\n')).not.toMatch(/app_rw/);
    expect(grants.join('\n')).toMatch(/SELECT ON .*processors.* TO app_worker/);
  });
  it('provisionAppLogin przypisuje wskazaną grupę (domyślnie app_rw)', async () => {
    const unsafe = vi.fn(async () => []);
    const sql = { unsafe } as unknown as Parameters<typeof provisionAppLogin>[0];
    await provisionAppLogin(sql, 'acos_worker', 'p', 'app_worker');
    await provisionAppLogin(sql, 'acos_app', 'p');
    const calls = unsafe.mock.calls.map((c) => String((c as unknown[])[0]));
    expect(calls[0]).toContain("GRANT app_worker TO %I");
    expect(calls[1]).toContain("GRANT app_rw TO %I");
  });
  it('0580 jawnie nadaje USAGE na schemacie public (P2-6), bez zapisu', () => {
    const m = readFileSync(new URL('../migrations/0580_app_worker_usage_public.sql', import.meta.url), 'utf8');
    expect(m).toMatch(/^GRANT USAGE ON SCHEMA public TO app_worker;/m);
    expect(m.split('\n').filter((l) => /^GRANT/i.test(l)).join('\n')).not.toMatch(/INSERT|UPDATE|DELETE|ALL/i);
  });
  it('cli provision-app-role wymaga osobnego hasla workera (P1-A)', () => {
    const cli = readFileSync(new URL('../src/cli.ts', import.meta.url), 'utf8');
    expect(cli).toContain('ACOS_DB_WORKER_PASSWORD_FILE');
    expect(cli).toMatch(/Haslo workera musi roznic sie/);
  });
});
