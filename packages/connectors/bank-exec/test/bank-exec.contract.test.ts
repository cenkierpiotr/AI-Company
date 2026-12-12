import { describe, expect, it } from 'vitest';
import { ModeViolationError } from '@acos/connector-sdk';
import {
  BankExecError,
  COMPENSATED_BY_CANCEL,
  COMPENSATED_BY_REFUND,
  FakeBankExecConnector,
  executionIdempotencyKey,
  isNightWarsaw,
} from '../src/index.js';

const DAY = { now: () => new Date('2026-12-01T10:00:00Z') }; // 11:00 Warszawa
const mk = (settle: 'pending' | 'executed' = 'executed') => {
  const c = new FakeBankExecConnector({ executeAllowed: true }, DAY, settle);
  c.registerDraft('d1');
  return c;
};

describe('bank-exec connector', () => {
  it('execute wymaga bramki', () => {
    expect(() => new FakeBankExecConnector({})).toThrow(ModeViolationError);
  });

  it('idempotencja: ten sam klucz = jeden przelew', async () => {
    const c = mk();
    const k = executionIdempotencyKey('d1', 100n);
    const a = await c.executePayment('d1', k);
    const b = await c.executePayment('d1', k);
    expect(b.reused).toBe(true);
    expect(b.externalRef).toBe(a.externalRef);
    expect(c.executedCount).toBe(1);
  });

  it('nieznany szkic jest odrzucony', async () => {
    await expect(mk().executePayment('x', 'k')).rejects.toMatchObject({ code: 'UNKNOWN_DRAFT' });
  });

  it('cisza nocna 19:00-06:55 Warszawa, niezaleznie od strefy procesu', () => {
    expect(isNightWarsaw(new Date('2026-12-01T17:59:00Z'))).toBe(false); // 18:59
    expect(isNightWarsaw(new Date('2026-12-01T18:00:00Z'))).toBe(true); // 19:00
    expect(isNightWarsaw(new Date('2026-12-02T05:54:00Z'))).toBe(true); // 06:54
    expect(isNightWarsaw(new Date('2026-12-02T05:55:00Z'))).toBe(false); // 06:55
    // lato (CEST, UTC+2): 19:00 lokalnie = 17:00 UTC
    expect(isNightWarsaw(new Date('2026-07-01T16:59:00Z'))).toBe(false);
    expect(isNightWarsaw(new Date('2026-07-01T17:00:00Z'))).toBe(true);
  });

  it('konektor sam odmawia w nocy', async () => {
    const c = new FakeBankExecConnector({ executeAllowed: true }, { now: () => new Date('2026-12-01T22:00:00Z') });
    c.registerDraft('d1');
    await expect(c.executePayment('d1', 'k')).rejects.toBeInstanceOf(BankExecError);
    expect(c.executedCount).toBe(0);
  });

  it('kompensacja: pending -> anulowanie, wykonana -> szkic zwrotu', async () => {
    const p = mk('pending');
    const r1 = await p.executePayment('d1', 'k1');
    expect((await p.compensate(r1.externalRef)).via).toBe(COMPENSATED_BY_CANCEL);
    const e = mk('executed');
    const r2 = await e.executePayment('d1', 'k2');
    expect((await e.compensate(r2.externalRef)).via).toBe(COMPENSATED_BY_REFUND);
    await expect(e.compensate(r2.externalRef)).rejects.toMatchObject({ code: 'NOT_CANCELLABLE' });
  });
});
