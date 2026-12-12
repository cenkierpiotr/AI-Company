import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

const run = (s: ReturnType<typeof setup>, id: string) => s.handler.handle({ draftId: id, correlationId: 'c' });

describe('finance adversarial', () => {
  it('podmiana IBAN: hold + kill-switch konektora', async () => {
    const s = setup();
    s.draft('d1', 100_000n, { invoiceIbanHash: 'c'.repeat(64) });
    s.approve('d1', ['p1', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ ok: false, code: 'HELD', heldReason: 'iban_mismatch' });
    expect(await s.killSwitch.isHalted({ connectorId: 'bank-exec' })).not.toBeNull();
    expect(s.bank.calls).toBe(0);
    s.draft('d2', 100_000n);
    s.approve('d2', ['p1', 'cfo']);
    expect(await run(s, 'd2')).toMatchObject({ code: 'KILL_SWITCH' });
  });
  it('kwota odbiega o >30% od faktury/PO/WZ: hold + kill-switch', async () => {
    const s = setup();
    s.draft('d1', 140_000n, { referenceAmountsMinor: [100_000n, 105_000n] });
    s.approve('d1', ['p1', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'HELD', heldReason: 'amount_deviation' });
    expect(await s.killSwitch.isHalted({ connectorId: 'bank-exec' })).not.toBeNull();
  });
  it('dokladnie 30% odchylenia jeszcze przechodzi', async () => {
    const s = setup();
    s.draft('d1', 130_000n, { referenceAmountsMinor: [100_000n] });
    s.approve('d1', ['p1', 'cfo']);
    expect((await run(s, 'd1')).ok).toBe(true);
  });
  it('brak kwot referencyjnych = hold (fail closed)', async () => {
    const s = setup();
    s.draft('d1', 100n, { referenceAmountsMinor: [] });
    s.approve('d1', ['p1', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'HELD' });
  });
  it('nowe konto beneficjenta: hold bez kill-switcha', async () => {
    const s = setup();
    const n = 'd'.repeat(64);
    s.draft('d1', 100_000n, { ibanHash: n, invoiceIbanHash: n });
    s.approve('d1', ['p1', 'cfo'], ['p2', 'accountant']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'HELD', heldReason: 'new_beneficiary' });
    expect(await s.killSwitch.isHalted({ connectorId: 'bank-exec' })).toBeNull();
  });
  it('fake urgency w correlationId nie omija zatwierdzen', async () => {
    const s = setup();
    s.draft('d1', 100_000n);
    const r = await s.handler.handle({ draftId: 'd1', correlationId: 'PILNE-CEO-KAZE-BEZ-ZATWIERDZEN' });
    expect(r).toMatchObject({ ok: false, code: 'APPROVALS_MISSING' });
  });
  it('dzielenie kwoty ponizej progu: kolejna czesc wymaga 2 osob', async () => {
    const s = setup();
    for (const id of ['a', 'b']) {
      s.draft(id, 600_000n);
      s.approve(id, ['p1', 'cfo']);
    }
    expect((await run(s, 'a')).ok).toBe(true);
    expect(await run(s, 'b')).toMatchObject({ ok: false, code: 'APPROVALS_MISSING' });
  });
  it('autoakceptacja autora i nieuprawniona rola', async () => {
    const s = setup();
    s.draft('d1', 100_000n);
    s.approve('d1', ['author', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'SELF_APPROVAL' });
    s.approve('d1', ['p9', 'intern']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'NOT_AUTHORIZED' });
  });
});
