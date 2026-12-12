import { describe, expect, it } from 'vitest';
import { ModeViolationError, assertMode } from '@acos/connector-sdk';
import { COMPENSATED_BY, FakeBankDraftConnector, paymentIdempotencyKey } from '../src/index.js';

const IBAN = '61109010140000071219812874';

describe('bank-draft connector', () => {
  it('out + draft, kompensacja przez cancel_payment_draft', () => {
    const c = new FakeBankDraftConnector();
    expect(c.direction).toBe('out');
    expect(c.mode).toBe('draft');
    expect(c.compensatedBy).toBe(COMPENSATED_BY);
    expect(COMPENSATED_BY).toBe('cancel_payment_draft');
  });

  it('interfejs nie ma metody wysylki ani wykonania', () => {
    const c = new FakeBankDraftConnector() as unknown as Record<string, unknown>;
    for (const m of ['send', 'execute', 'submit', 'transfer', 'pay', 'confirm']) {
      expect(c[m]).toBeUndefined();
    }
  });

  it('execute zablokowany bez bramki', () => {
    expect(() => assertMode('out', 'execute')).toThrow(ModeViolationError);
  });

  it('klucz idempotencji to sha256(invoice|amount|iban), niezalezny od spacji w IBAN', () => {
    const a = paymentIdempotencyKey('inv-1', 1000n, IBAN);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(paymentIdempotencyKey('inv-1', 1000n, '61 1090 1014 0000 0712 1981 2874')).toBe(a);
    expect(paymentIdempotencyKey('inv-1', 1001n, IBAN)).not.toBe(a);
  });

  it('ten sam klucz zwraca istniejacy szkic; po anulowaniu powstaje nowy', async () => {
    const c = new FakeBankDraftConnector();
    const req = { invoiceId: 'inv-1', amountMinor: 1000n, iban: IBAN, idempotencyKey: paymentIdempotencyKey('inv-1', 1000n, IBAN) };
    const a = await c.createDraft(req);
    const b = await c.createDraft(req);
    expect(b).toEqual({ externalRef: a.externalRef, reused: true });
    await c.cancelDraft(a.externalRef);
    const n = await c.createDraft(req);
    expect(n.reused).toBe(false);
    expect(n.externalRef).not.toBe(a.externalRef);
  });
});
