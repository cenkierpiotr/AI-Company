import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { KsefSendHandler, type KsefWriteGateway } from '../../src/p2p/ksef-send.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

function mk(opts: { enabled?: boolean; approver?: string | null } = {}) {
  const audit = new FakeAuditSink();
  const killSwitch = new KillSwitchService(new InMemoryKillSwitchStore(), audit);
  let calls = 0;
  const gateway: KsefWriteGateway = {
    async submitInvoice() {
      calls += 1;
      return { id: 's1', ksefNumber: 'K1', upoBlobKey: 'u', upoSha256: 'h', reused: false };
    },
  };
  const h = new KsefSendHandler({
    gateway,
    killSwitch,
    audit,
    executeEnabled: async () => opts.enabled ?? true,
    approvedBy: async () => (opts.approver === undefined ? 'p1' : opts.approver),
  });
  return { h, killSwitch, calls: () => calls };
}
const cmd = { invoiceRef: 'f1', xml: '<f/>', correlationId: 'c' };

describe('cmd.ksef.send', () => {
  it('przechodzi gdy tryb wlaczony i zatwierdzone', async () => {
    const s = mk();
    expect(await s.h.handle(cmd)).toMatchObject({ ok: true, ksefNumber: 'K1' });
  });
  it('tryb execute wylaczony: odmowa', async () => {
    const s = mk({ enabled: false });
    expect(await s.h.handle(cmd)).toMatchObject({ ok: false, code: 'EXECUTE_NOT_ENABLED' });
    expect(s.calls()).toBe(0);
  });
  it('bez zatwierdzenia: odmowa', async () => {
    const s = mk({ approver: null });
    expect(await s.h.handle(cmd)).toMatchObject({ ok: false, code: 'NOT_APPROVED' });
    expect(s.calls()).toBe(0);
  });
  it('kill-switch konektora blokuje', async () => {
    const s = mk();
    await s.killSwitch.engage({ scope: 'connector', targetId: 'ksef-write' }, { kind: 'system', id: 't' }, 'test');
    expect(await s.h.handle(cmd)).toMatchObject({ ok: false, code: 'KILL_SWITCH' });
    expect(s.calls()).toBe(0);
  });
});

describe('jedyna sciezka wysylki do KSeF', () => {
  it('submitInvoice wolany tylko z handlera cmd.ksef.send', () => {
    const root = resolve(import.meta.dirname, '../../../..');
    const skip = new Set(['node_modules', 'dist', '.git', '.claude', 'test']);
    const walk = (d: string, out: string[] = []): string[] => {
      for (const n of readdirSync(d)) {
        if (skip.has(n)) continue;
        const p = join(d, n);
        if (statSync(p).isDirectory()) walk(p, out);
        else if (p.endsWith('.ts')) out.push(p);
      }
      return out;
    };
    const callers = [...walk(join(root, 'apps')), ...walk(join(root, 'packages'))]
      .filter((f) => /\.submitInvoice\(/.test(readFileSync(f, 'utf8')))
      .map((f) => relative(root, f));
    expect(callers).toEqual(['apps/core/src/p2p/ksef-send.ts']);
  });
});
