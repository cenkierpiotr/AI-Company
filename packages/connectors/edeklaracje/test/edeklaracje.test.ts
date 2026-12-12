import { describe, expect, it } from 'vitest';
import { FakeEdeklaracjaConnector } from '../src/index.js';

const payload = { form: 'VAT-UE' as const, totalMinor: 5000 };

describe('konektor e-Deklaracje (fake, draft)', () => {
  it('jest out/draft, szkic idempotentny', async () => {
    const c = new FakeEdeklaracjaConnector();
    expect([c.direction, c.mode]).toEqual(['out', 'draft']);
    const a = await c.prepareFiling('2026-11', payload);
    const b = await c.prepareFiling('2026-11', payload);
    expect(a.draftId).toBe(b.draftId);
    expect(c.drafts.size).toBe(1);
  });

  it('odrzuca nieznany formularz i dodatkowe pola', async () => {
    const c = new FakeEdeklaracjaConnector();
    await expect(c.prepareFiling('2026-11', { ...payload, form: 'XYZ' })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
    await expect(c.prepareFiling('2026-11', { ...payload, extra: 1 })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
  });

  it('submit bez zatwierdzenia rzuca', async () => {
    const c = new FakeEdeklaracjaConnector();
    const d = await c.prepareFiling('2026-11', payload);
    await expect(c.submit(d.draftId, null)).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(c.submitCalls).toBe(0);
    expect((await c.submit(d.draftId, 'p1')).reused).toBe(false);
  });
});
