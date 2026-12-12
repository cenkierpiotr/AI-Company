import { describe, expect, it } from 'vitest';
import { FakeClock } from '@acos/testing';
import { MemoryBlobStore } from '@acos/storage';
import { FakeKsefWriteServer, KsefWriteConnector, MapSecretStore } from '@acos/connector-ksef-write';
import { GusConnector } from '@acos/connector-gus';
import { ViesConnector } from '@acos/connector-vies';
import { WhitelistConnector } from '@acos/connector-whitelist';
import type { HttpTransport } from '@acos/connector-sdk';
import { createKsefSend, createVendorRegistries, isKsefWriteEnabled, isVendorRegistriesEnabled } from '../../src/authorities/wire.js';
import { InMemoryKillSwitchStore, KillSwitchService } from '../../src/safety/kill-switch.js';
import { FakeAuditSink } from '../../src/safety/fake-audit-sink.js';

function ksefDeps(approver: string | null, executeEnabled = true) {
  const clock = new FakeClock(new Date('2026-12-01T10:00:00Z'));
  const server = new FakeKsefWriteServer();
  const connector = new KsefWriteConnector({ executeAllowed: true }, { transport: server, secrets: new MapSecretStore({ ksef_write_token: 't' }), blobs: new MemoryBlobStore(() => clock.now()), clock });
  const audit = new FakeAuditSink();
  return { server, deps: { gateway: connector, killSwitch: new KillSwitchService(new InMemoryKillSwitchStore(), audit), audit, executeEnabled: async () => executeEnabled, approvedBy: async () => approver } };
}
const cmd = { invoiceRef: 'f1', xml: '<f/>', correlationId: 'c' };

describe('ksef-write za flaga', () => {
  it('domyslnie wylaczone', () => {
    expect(isKsefWriteEnabled({})).toBe(false);
    expect(createKsefSend({}, ksefDeps('p1').deps)).toBeUndefined();
  });

  it('z flaga: wysyla przez fake serwer tylko po zatwierdzeniu i w trybie execute', async () => {
    const env = { KSEF_WRITE_ENABLED: '1' };
    const ok = ksefDeps('p1');
    expect(await createKsefSend(env, ok.deps)!.handle(cmd)).toMatchObject({ ok: true, ksefNumber: 'FAKE-KSEF-1' });
    const noApproval = ksefDeps(null);
    expect(await createKsefSend(env, noApproval.deps)!.handle(cmd)).toMatchObject({ ok: false, code: 'NOT_APPROVED' });
    const noExec = ksefDeps('p1', false);
    expect(await createKsefSend(env, noExec.deps)!.handle(cmd)).toMatchObject({ ok: false, code: 'EXECUTE_NOT_ENABLED' });
    expect(noApproval.server.calls + noExec.server.calls).toBe(0);
  });
});

const json = (body: unknown): HttpTransport => ({ request: async () => ({ status: 200, headers: {}, body: JSON.stringify(body) }) });

describe('rejestry GUS/VIES/Biala Lista za flaga', () => {
  const ports = {
    whitelist: new WhitelistConnector({ transport: json({ result: { accountAssigned: 'TAK' } }) }),
    vies: new ViesConnector({ transport: json({ isValid: true, name: 'Lumera' }) }),
    gus: { byNip: async () => ({ name: 'Lumera sp. z o.o.', status: 'active' as const }) },
  };

  it('domyslnie wylaczone', () => {
    expect(isVendorRegistriesEnabled({})).toBe(false);
    expect(createVendorRegistries({}, ports)).toBeUndefined();
  });

  it('z flaga porty dzialaja na fake transportach', async () => {
    const r = createVendorRegistries({ VENDOR_REGISTRIES_ENABLED: '1' }, ports)!;
    expect(await r.whitelist.checkAccount('5260250995', '12345678901234567890123456', '2026-12-01')).toBe(true);
    expect(await r.vies.check('DE', '123456789')).toEqual({ valid: true, name: 'Lumera' });
    expect((await r.gus.byNip('5260250995'))?.status).toBe('active');
  });

  it('GusConnector spelnia port GusPort (typy) i klucz nie jest potrzebny do konstrukcji', () => {
    const g = new GusConnector({ transport: json({}), apiKey: async () => 'k' });
    const p: { byNip(nip: string): Promise<{ name: string; status: 'active' | 'inactive' } | null> } = g;
    expect(typeof p.byNip).toBe('function');
  });
});
