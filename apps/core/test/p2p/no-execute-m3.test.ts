import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { InMemoryConnectorSettings, ModeViolationError } from '@acos/connector-sdk';

const ROOT = resolve(__dirname, '../../../..');

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist' || name === 'test') continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(ts|tsx|sql)$/.test(name)) out.push(p);
  }
  return out;
}

describe('M3: brak sciezki wykonania platnosci', () => {
  const srcFiles = [...walk(join(ROOT, 'packages/connectors')), ...walk(join(ROOT, 'apps/core/src'))];

  it('klient bankowy importowany tylko w module draft (core zaleznosci nie importuje pakietu)', () => {
    const offenders = srcFiles.filter((f) => {
      const rel = relative(ROOT, f);
      if (rel.startsWith('packages/connectors/bank-draft/')) return false;
      return /from ['"]@acos\/connector-bank-draft['"]/.test(readFileSync(f, 'utf8'));
    });
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it('zaden plik zrodlowy nie wola metody wykonania/wysylki przelewu', () => {
    const re = /\b(executePayment|sendTransfer|submitTransfer|initiateTransfer|bank\.(send|execute|transfer|pay)\()/;
    // M6-T02: jedyne dozwolone miejsca (konektor wykonania + handler cmd.payment.execute); to egzekwuje tez payment-exec-single-path.test.ts.
    const allowed = new Set(['packages/connectors/bank-exec/src/index.ts', 'apps/core/src/p2p/payment-exec.ts']);
    const offenders = srcFiles.filter((f) => !allowed.has(relative(ROOT, f)) && re.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => relative(ROOT, f))).toEqual([]);
  });

  it('compliance_gates.execute_allowed nie istnieje albo nie jest wlaczone w migracjach', () => {
    const migDir = join(ROOT, 'packages/db/migrations');
    const sqls = readdirSync(migDir).filter((f) => f.endsWith('.sql'));
    for (const f of sqls) {
      const sql = readFileSync(join(migDir, f), 'utf8');
      expect(sql, f).not.toMatch(/execute_allowed[^;\n]*(DEFAULT\s+true|=\s*true|SET\s+execute_allowed\s*=\s*true)/i);
    }
  });

  it('proba connector_settings.mode=execute dla bank-draft rzuca blad', () => {
    const settings = new InMemoryConnectorSettings();
    expect(() =>
      settings.set({ connector: 'bank-draft', direction: 'out', mode: 'execute', changedBy: 'u1', reasonCode: 'try_execute' }),
    ).toThrow(ModeViolationError);
    expect(settings.get('bank-draft', 'out').mode).toBe('draft');
  });
});
