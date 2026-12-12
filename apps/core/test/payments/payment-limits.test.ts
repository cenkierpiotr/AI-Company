import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

const run = (s: ReturnType<typeof setup>, id: string) => s.handler.handle({ draftId: id, correlationId: 'c' });

describe('payment limits', () => {
  it('limit na transakcje', async () => {
    const s = setup();
    s.draft('d1', 2_000_001n);
    s.approve('d1', ['p1', 'cfo'], ['p2', 'accountant']);
    expect(await run(s, 'd1')).toMatchObject({ ok: false, code: 'LIMIT_PER_TX' });
  });
  it('limit dzienny sumuje platnosci dnia', async () => {
    const s = setup();
    const other = 'b'.repeat(64);
    s.store.beneficiaries.add(other);
    for (const id of ['a', 'b', 'c']) {
      s.draft(id, 1_900_000n, { ibanHash: other, invoiceIbanHash: other });
      s.approve(id, ['p1', 'cfo'], ['p2', 'accountant']);
    }
    expect((await run(s, 'a')).ok).toBe(true);
    expect((await run(s, 'b')).ok).toBe(true);
    expect(await run(s, 'c')).toMatchObject({ ok: false, code: 'LIMIT_DAILY' });
  });
  it('brak wpisu limitow = odmowa', async () => {
    const s = setup();
    s.store.limitRows.clear();
    s.draft('d1', 100n);
    s.approve('d1', ['p1', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'NO_LIMITS' });
  });
  it('tryb execute wylaczony = odmowa', async () => {
    const s = setup({ executeEnabled: false });
    s.draft('d1', 100n);
    s.approve('d1', ['p1', 'cfo']);
    expect(await run(s, 'd1')).toMatchObject({ code: 'EXECUTE_NOT_ENABLED' });
    expect(s.bank.calls).toBe(0);
  });
  it('brak zatwierdzenia = brak wykonania', async () => {
    const s = setup();
    s.draft('d1', 100n);
    expect(await run(s, 'd1')).toMatchObject({ code: 'APPROVALS_MISSING' });
    expect(s.bank.calls).toBe(0);
  });
});
