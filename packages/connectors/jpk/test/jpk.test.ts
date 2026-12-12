import { describe, expect, it } from 'vitest';
import { FakeJpkConnector, JpkError } from '../src/index.js';

const entry = { docNo: 'FV/Lumera/1', counterpartyNip: '5260250995', netMinor: 10000, vatMinor: 2300, side: 'sales' as const };

describe('konektor JPK (fake, draft)', () => {
  it('jest out/draft', () => {
    const c = new FakeJpkConnector();
    expect([c.direction, c.mode]).toEqual(['out', 'draft']);
  });

  it('szkic idempotentny: ten sam okres i tresc daje ten sam szkic', async () => {
    const c = new FakeJpkConnector();
    const a = await c.prepareFiling('2026-11', { entries: [entry] });
    const b = await c.prepareFiling('2026-11', { entries: [entry] });
    expect(a.draftId).toBe(b.draftId);
    expect([a.reused, b.reused]).toEqual([false, true]);
    expect(c.drafts.size).toBe(1);
  });

  it('odrzuca nieznane pola (nic spoza ksiag nie wchodzi do szkicu) i zly okres', async () => {
    const c = new FakeJpkConnector();
    await expect(c.prepareFiling('2026-11', { entries: [{ ...entry, note: 'dane osobowe' }] })).rejects.toMatchObject({ code: 'INVALID_PAYLOAD' });
    await expect(c.prepareFiling('2026-13', { entries: [] })).rejects.toMatchObject({ code: 'INVALID_PERIOD' });
  });

  it('submit bez zatwierdzenia rzuca i nic nie sklada; po zatwierdzeniu jest idempotentny', async () => {
    const c = new FakeJpkConnector();
    const d = await c.prepareFiling('2026-11', { entries: [entry] });
    await expect(c.submit(d.draftId, null)).rejects.toBeInstanceOf(JpkError);
    await expect(c.submit(d.draftId, '')).rejects.toMatchObject({ code: 'NOT_APPROVED' });
    expect(c.submitCalls).toBe(0);
    const r1 = await c.submit(d.draftId, 'p1');
    const r2 = await c.submit(d.draftId, 'p1');
    expect(r1.receiptRef).toBe(r2.receiptRef);
    expect([r1.reused, r2.reused]).toEqual([false, true]);
    expect(c.submitCalls).toBe(1);
    await expect(c.submit('jpk-nieznany', 'p1')).rejects.toMatchObject({ code: 'UNKNOWN_DRAFT' });
  });
});
