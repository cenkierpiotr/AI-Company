import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import { ErasureService, InMemoryErasureRefusalStore, isErasureRegistryEnabled, type ErasureRequest } from '../../src/erasure/index.js';

const DECIDER = 'a0000000-0000-4000-8000-000000000001';
const base = (over: Partial<ErasureRequest> = {}): ErasureRequest => ({
  subjectRef: 'subj-1',
  dataCategory: 'payroll.timesheets',
  retentionClass: 'payroll',
  retentionStartIso: '2026-01-01T00:00:00.000Z',
  decidedBy: DECIDER,
  reason: 'Obowiazek przechowywania dokumentacji placowej (art. 17 ust. 3 lit. b RODO).',
  ...over,
});

function setup() {
  const clock = new FakeClock(new Date('2026-12-07T10:00:00Z'));
  const store = new InMemoryErasureRefusalStore();
  return { clock, store, svc: new ErasureService(store, clock) };
}

describe('rejestr odmow usuniecia (art. 17 RODO)', () => {
  it('flaga domyslnie wlaczona, wylaczenie tylko jawnym opt-outem', () => {
    expect(isErasureRegistryEnabled({})).toBe(true);
    expect(isErasureRegistryEnabled({ ACOS_ERASURE_REGISTRY_ENABLED: '0' })).toBe(false);
    expect(isErasureRegistryEnabled({ ACOS_ERASURE_REGISTRY_ENABLED: 'false' })).toBe(false);
    expect(isErasureRegistryEnabled({ ACOS_ERASURE_REGISTRY_ENABLED: '1' })).toBe(true);
  });

  it('dane objete retencja: kasowanie zablokowane, odmowa zapisana z podstawa i terminem', async () => {
    const { svc, store } = setup();
    const out = await svc.evaluate(base());
    expect(out.allowed).toBe(false);
    if (out.allowed) return;
    expect(out.refusal.decision).toBe('refused');
    expect(out.refusal.legalBasis).toContain('KP art. 94');
    // 2026-01-01 + 11 * 365 dni
    expect(out.refusal.retainedUntil).toBe('2036-12-29T00:00:00.000Z');
    expect(store.rows).toHaveLength(1);
  });

  it('assertErasable rzuca erasure_blocked i zostawia slad', async () => {
    const { svc } = setup();
    await expect(svc.assertErasable(base({ partial: true }))).rejects.toThrow(/erasure_blocked/);
    const h = await svc.history('subj-1');
    expect(h).toHaveLength(1);
    expect(h[0]?.decision).toBe('partial');
  });

  it('po uplywie terminu retencji kasowanie dozwolone, bez wpisu w rejestrze', async () => {
    const { svc, store, clock } = setup();
    clock.set(new Date('2040-01-01T00:00:00Z'));
    expect(await svc.evaluate(base())).toEqual({ allowed: true });
    expect(store.rows).toHaveLength(0);
  });

  it('klasa bez minimum ustawowego: kasowanie dozwolone', async () => {
    const { svc, store } = setup();
    expect(await svc.evaluate(base({ retentionClass: 'marketing_consent' }))).toEqual({ allowed: true });
    expect(store.rows).toHaveLength(0);
  });

  it('active() zwraca tylko obowiazujace odmowy; walidacja wejscia', async () => {
    const { svc, clock } = setup();
    await svc.evaluate(base({ retentionClass: 'accounting', retentionStartIso: '2026-06-01T00:00:00.000Z' }));
    await svc.evaluate(base({ subjectRef: 'subj-2' }));
    expect(await svc.active()).toHaveLength(2);
    clock.set(new Date('2033-01-01T00:00:00Z'));
    // ksiegowe: 6 lat od 2026-06-01 (do 2032-05-30) wygasly; plac: 11 lat od 2026-01-01 nadal obowiazuja
    const active = await svc.active();
    expect(active.map((r) => r.subjectRef)).toEqual(['subj-2']);
    await expect(svc.evaluate(base({ retentionStartIso: 'nie-data' }))).rejects.toThrow(/retentionStartIso/);
    await expect(svc.evaluate(base({ reason: '  ' }))).rejects.toThrow(/pusty/);
  });
});
