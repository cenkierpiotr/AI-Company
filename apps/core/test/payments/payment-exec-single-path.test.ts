import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = resolve(import.meta.dirname, '../../../..');
const SKIP = new Set(['node_modules', 'dist', '.git', '.claude', 'test']);

function walk(dir: string, out: string[] = []): string[] {
  for (const n of readdirSync(dir)) {
    if (SKIP.has(n)) continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (p.endsWith('.ts')) out.push(p);
  }
  return out;
}

describe('jedyna sciezka wykonania platnosci', () => {
  it('executePayment wolany tylko z handlera cmd.payment.execute', () => {
    const files = [...walk(join(ROOT, 'apps')), ...walk(join(ROOT, 'packages'))];
    const callers = files
      .filter((f) => /\.executePayment\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(ROOT, f))
      .sort();
    expect(callers).toEqual(['apps/core/src/p2p/payment-exec.ts']);
  });
  it('handler sprawdza bramki przed wywolaniem banku', () => {
    const src = readFileSync(join(ROOT, 'apps/core/src/p2p/payment-exec.ts'), 'utf8');
    const call = src.indexOf('.executePayment(');
    for (const gate of ['killSwitchGate(', 'executeEnabled()', 'isQuietHours(', 'evaluateFourEyes(']) {
      const at = src.indexOf(gate);
      expect(at).toBeGreaterThan(-1);
      expect(at).toBeLessThan(call);
    }
  });
});
