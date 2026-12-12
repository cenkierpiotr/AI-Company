import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Przelacznik alert_email: OFF => konfiguracja z odbiorca null (bez e-mail), ON => odbiorca z config.
const OPS = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'infra', 'ops');
const dir = mkdtempSync(join(tmpdir(), 'acos-am-'));

function fakePsql(output: string, exit = 0): string {
  const p = join(dir, `psql-${Math.random().toString(36).slice(2)}.sh`);
  writeFileSync(p, `#!/bin/sh\n${exit === 0 ? `printf '%s\\n' '${output}'` : 'echo "db down" >&2'}\nexit ${exit}\n`);
  chmodSync(p, 0o755);
  return p;
}
function render(env: Record<string, string>) {
  const out = join(dir, `am-${Math.random().toString(36).slice(2)}.yml`);
  const r = spawnSync('bash', [join(OPS, 'render-alertmanager.sh'), out], { env: { PATH: process.env['PATH'] ?? '', ...env }, encoding: 'utf8' });
  return { r, text: r.status === 0 ? readFileSync(out, 'utf8') : '' };
}

describe('render-alertmanager.sh + przelacznik alert_email', () => {
  it('domyslnie (brak wiersza w DB) OFF: odbiorca null, zero e-mail', () => {
    const { r, text } = render({ PSQL_CMD: fakePsql('') });
    expect(r.status).toBe(0);
    expect(text).toContain('receiver: "null"');
    expect(text).not.toContain('email_configs');
    expect(text).not.toContain('smtp_');
  });
  it('enabled=false w DB: odbiorca null mimo ustawionego ALERT_EMAIL w srodowisku', () => {
    const { text } = render({ PSQL_CMD: fakePsql('false|a@b.pl|smtp.x.pl:587'), ALERT_EMAIL: 'a@b.pl' });
    expect(text).not.toContain('email_configs');
  });
  it('enabled=true w DB: odbiorca i host z config', () => {
    const { r, text } = render({ PSQL_CMD: fakePsql('true|ala@firma.pl|smtp.firma.pl:465') });
    expect(r.status).toBe(0);
    expect(text).toContain("to: 'ala@firma.pl'");
    expect(text).toContain("smtp_smarthost: 'smtp.firma.pl:465'");
    expect(text).not.toContain('__');
  });
  it('enabled=true bez smtp_host: domyslny smtp.gmail.com:587', () => {
    expect(render({ PSQL_CMD: fakePsql('true|ala@firma.pl|') }).text).toContain("smtp_smarthost: 'smtp.gmail.com:587'");
  });
  it('enabled=true z niepoprawnym adresem: blad, brak pliku', () => {
    const { r } = render({ PSQL_CMD: fakePsql("true|a'b@x.pl|") });
    expect(r.status).not.toBe(0);
  });
  it('blad zapytania do DB: skrypt konczy sie bledem (nie nadpisuje configu)', () => {
    expect(render({ PSQL_CMD: fakePsql('', 1) }).r.status).not.toBe(0);
  });
  it('bez PSQL_CMD: domyslnie OFF; tryb reczny wymaga ALERT_EMAIL_ENABLED=1', () => {
    expect(render({ ALERT_EMAIL: 'a@b.pl' }).text).not.toContain('email_configs');
    expect(render({ ALERT_EMAIL_ENABLED: '1', ALERT_EMAIL: 'a@b.pl' }).text).toContain("to: 'a@b.pl'");
  });
});

describe('feature-setting.sh', () => {
  const run = (psql: string, key = 'offsite_backup') =>
    spawnSync('bash', [join(OPS, 'feature-setting.sh'), key], { env: { PATH: process.env['PATH'] ?? '', PSQL_CMD: psql }, encoding: 'utf8' });
  it('on/off/brak wiersza', () => {
    expect(run(fakePsql('true'))).toMatchObject({ status: 0, stdout: 'on\n' });
    expect(run(fakePsql('false'))).toMatchObject({ status: 1, stdout: 'off\n' });
    expect(run(fakePsql(''))).toMatchObject({ status: 1, stdout: 'off\n' });
    expect(run(fakePsql('true'), "x'; drop").status).toBe(2);
  });
});
