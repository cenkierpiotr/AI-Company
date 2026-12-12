import { describe, expect, it } from 'vitest';
import { setup } from './helpers.js';

describe('payment idempotency', () => {
  it('ponowne wywolanie nie wykonuje drugiego przelewu ani nie liczy sie podwojnie', async () => {
    const s = setup();
    s.draft('d1', 1_500_000n);
    s.approve('d1', ['p1', 'cfo'], ['p2', 'accountant']);
    const a = await s.handler.handle({ draftId: 'd1', correlationId: 'c' });
    const b = await s.handler.handle({ draftId: 'd1', correlationId: 'c' });
    expect(a.ok && b.ok).toBe(true);
    if (a.ok && b.ok) {
      expect(b.reused).toBe(true);
      expect(b.externalRef).toBe(a.externalRef);
    }
    expect(s.bank.calls).toBe(1);
    expect(s.store.executions.filter((e) => e.status === 'executed')).toHaveLength(1);
  });
  it('kompensacja wykonanej platnosci idzie przez szkic zwrotu i trafia do audytu', async () => {
    const s = setup();
    const r = await s.handler.compensate('pay-1');
    expect(r.via).toBe('refund_payment_draft');
    expect(s.audit.entries.some((e) => e.action === 'payment.execute.compensated')).toBe(true);
  });
});
