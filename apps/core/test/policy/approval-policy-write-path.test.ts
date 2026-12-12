import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

// ADR-0025: zapis approval_policies / approval_consents / approval_limits wylacznie w magazynie (wywoluje go modul admina).
// Agent i reszta kodu nie maja sciezki zapisu.
const SRC = join(__dirname, '../../src');
const ALLOWED = new Set(['policy/approval-policy-store.ts']);
const WRITE = /(INSERT\s+INTO|UPDATE|DELETE\s+FROM)\s+approval_(policies|consents|limits|policy_history|presets)\b/i;

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('sciezka zapisu polityk akceptacji', () => {
  it('SQL zapisujacy polityki wystepuje tylko w magazynie', () => {
    const offenders = walk(SRC).filter((f) => !ALLOWED.has(relative(SRC, f)) && WRITE.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => relative(SRC, f))).toEqual([]);
  });

  it('jedynym wywolujacym zapis magazynu jest modul admina (savePolicy/grantConsent/saveLimit)', () => {
    const CALL = /(?<!admin)\.(savePolicy|grantConsent|saveLimit|revokeConsent)\(/;
    const allowed = new Set(['policy/approval-policy-admin.ts', 'policy/approval-policy-store.ts']);
    const offenders = walk(SRC).filter((f) => !allowed.has(relative(SRC, f)) && CALL.test(readFileSync(f, 'utf8')));
    expect(offenders.map((f) => relative(SRC, f))).toEqual([]);
  });
});
