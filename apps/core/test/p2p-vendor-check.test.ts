import { describe, expect, it } from 'vitest';
import { InMemoryKillSwitchStore } from '../src/safety/kill-switch.js';
import { InMemoryCounterpartyStore, hashNip } from '../src/p2p/counterparty-store.js';
import { checkVendor, type VendorCheckDeps, type VendorCheckInput } from '../src/p2p/vendor-check.js';
import { DEFAULT_PAYMENT_SETTINGS, parsePaymentSettings } from '../src/p2p/payment-settings.js';

const mpp = { version: 't', review_by: '2099-01-01', threshold_minor: 1_500_000, gtu_codes: ['GTU_01'] };
const base: VendorCheckInput = {
  nip: '5260250995', countryCode: 'PL', account: '61109010140000071219812874',
  grossMinor: 2_000_000, currency: 'PLN', gtu: [], paymentDate: '2026-12-10',
};

function mk(over: Partial<VendorCheckDeps> = {}) {
  const calls = { wl: 0, vies: 0, gus: 0 };
  const deps: VendorCheckDeps = {
    whitelist: { checkAccount: async () => { calls.wl++; return true; } },
    vies: { check: async () => { calls.vies++; return { valid: true, name: 'X GmbH' }; } },
    gus: { byNip: async () => { calls.gus++; return { name: 'Firma', status: 'active' }; } },
    store: new InMemoryCounterpartyStore(),
    killSwitch: new InMemoryKillSwitchStore(),
    settings: DEFAULT_PAYMENT_SETTINGS,
    mpp,
    now: () => new Date('2026-12-01T10:00:00Z'),
    timeoutMs: 50,
    ...over,
  };
  return { deps, calls };
}

describe('checkVendor', () => {
  it('PL, rachunek na bialej liscie, aktywny: ok', async () => {
    const { deps } = mk();
    expect(await checkVendor(base, deps)).toMatchObject({ status: 'ok', reasons: [] });
  });
  it('rachunek poza lista: blocked', async () => {
    const { deps } = mk({ whitelist: { checkAccount: async () => false } });
    expect(await checkVendor(base, deps)).toMatchObject({ status: 'blocked', reasons: ['WHITELIST_ACCOUNT_NOT_LISTED'] });
  });
  it('kwota <= progu: Biala Lista nie jest pytana', async () => {
    const { deps, calls } = mk();
    await checkVendor({ ...base, grossMinor: 1_500_000 }, deps);
    expect(calls.wl).toBe(0);
  });
  it('prog konfigurowalny z instance_settings', async () => {
    const { deps, calls } = mk({ settings: parsePaymentSettings({ whitelist_threshold_minor: 100 }) });
    await checkVendor({ ...base, grossMinor: 101 }, deps);
    expect(calls.wl).toBe(1);
  });
  it('powyzej progu bez rachunku: needs_attention', async () => {
    const { deps } = mk();
    expect(await checkVendor({ ...base, account: undefined }, deps)).toMatchObject({ status: 'needs_attention', reasons: ['WHITELIST_ACCOUNT_MISSING'] });
  });
  it('GUS: nieaktywny blocked, brak w rejestrze blocked', async () => {
    expect((await checkVendor(base, mk({ gus: { byNip: async () => ({ name: 'F', status: 'inactive' }) } }).deps)).reasons).toContain('GUS_INACTIVE');
    expect((await checkVendor(base, mk({ gus: { byNip: async () => null } }).deps)).reasons).toContain('GUS_NOT_FOUND');
  });
  it('awaria uslugi: needs_attention, nie ok, i bez cache', async () => {
    const store = new InMemoryCounterpartyStore();
    const { deps } = mk({ store, whitelist: { checkAccount: async () => { throw new Error('503'); } } });
    const r = await checkVendor(base, deps);
    expect(r).toMatchObject({ status: 'needs_attention', reasons: ['WHITELIST_UNAVAILABLE'] });
    expect(await store.get(hashNip(base.nip))).toBeNull();
  });
  it('timeout 10 s (tu 50 ms): needs_attention', async () => {
    const { deps } = mk({ whitelist: { checkAccount: () => new Promise<boolean>(() => undefined) } });
    expect((await checkVendor(base, deps)).reasons).toEqual(['WHITELIST_TIMEOUT']);
  });
  it('kill-switch konektora lub global: needs_attention, usluga nie wolana', async () => {
    const ks = new InMemoryKillSwitchStore();
    await ks.engage({ scope: 'connector', targetId: 'whitelist' }, 'u', 'test');
    const { deps, calls } = mk({ killSwitch: ks });
    expect((await checkVendor(base, deps)).reasons).toEqual(['WHITELIST_KILL_SWITCH']);
    expect(calls.wl).toBe(0);
    const g = new InMemoryKillSwitchStore();
    await g.engage({ scope: 'global' }, 'u', 'test');
    expect((await checkVendor(base, mk({ killSwitch: g }).deps)).status).toBe('needs_attention');
  });
  it('UE: VIES valid ok, invalid blocked, awaria needs_attention', async () => {
    const eu = { ...base, countryCode: 'DE', nip: '123456789', account: undefined };
    expect((await checkVendor(eu, mk().deps)).status).toBe('ok');
    expect((await checkVendor(eu, mk({ vies: { check: async () => ({ valid: false, name: null }) } }).deps)).reasons).toEqual(['VIES_INVALID']);
    expect((await checkVendor(eu, mk({ vies: { check: async () => { throw new Error('x'); } } }).deps)).status).toBe('needs_attention');
  });
  it('cache 24 h: drugie wywolanie nie pyta uslug, po 24 h pyta', async () => {
    let t = new Date('2026-12-01T10:00:00Z');
    const { deps, calls } = mk({ now: () => t });
    await checkVendor(base, deps);
    await checkVendor(base, deps);
    expect(calls.gus).toBe(1);
    t = new Date('2026-12-02T10:00:01Z');
    await checkVendor(base, deps);
    expect(calls.gus).toBe(2);
  });
  it('zmiana rachunku uniewaznia cache', async () => {
    const { deps, calls } = mk();
    await checkVendor(base, deps);
    await checkVendor({ ...base, account: '11109010140000071219812875' }, deps);
    expect(calls.wl).toBe(2);
  });
  it('MPP wyliczane niezaleznie od statusu', async () => {
    const { deps } = mk();
    expect((await checkVendor({ ...base, gtu: ['GTU_01'] }, deps)).mpp).toBe(true);
  });
  it('wynik nie zawiera numeru rachunku ani NIP', async () => {
    const { deps } = mk();
    const s = JSON.stringify(await checkVendor(base, deps));
    expect(s).not.toContain(base.account as string);
    expect(s).not.toContain(base.nip);
  });
});
