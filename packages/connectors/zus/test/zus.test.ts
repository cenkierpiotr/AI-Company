import { describe, expect, it } from 'vitest';
import { FakeZusConnector } from '../src/index.js';

const payload = { insuredCount: 7, contributionsMinor: 123456 };

describe('konektor ZUS DRA (fake, draft)', () => {
  it('jest out/draft, szkic idempotentny', async () => {
    const c = new FakeZusConnector();
    expect([c.direction, c.mode]).toEqual(['out', 'draft']);
    const a = await c.prepareFiling('2026-11', payload);
    const b = await c.prepareFiling('2026-11', payload);
    expect(a.draftId).toBe(b.draftId);
    expect(a.entryCount).toBe(7);
    expect(c.drafts.size).toBe(1);
  });

  it('tylko agregaty: dane osobowe w payloadzie sa odrzucone', async () => {
    const c = new FakeZusConnector();
    await expect(c.prepareFiling('2026-11', { ...payload, pesel: '00000000000' })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
    await expect(c.prepareFiling('2026-11', { insuredCount: -1, contributionsMinor: 1 })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('submit bez zatwierdzenia rzuca', async () => {
    const c = new FakeZusConnector();
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, null)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(c.submitCalls).toBe(0);
    expect((await c.submit(d.draftId, 'p1')).receiptRef).toMatch(/^FAKE-ZUS-/);
  });
});
