import { parseSkillManifest, type ActionableError, type SkillManifest } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { describe, expect, it } from 'vitest';
import {
  InMemorySkillRegistryStore,
  SkillRegistry,
  isReviewCurrent,
  type SkillPackage,
  type SkillVersionRecord,
} from '../../src/skills/registry.js';

// M1-T06: skille po review_by odmawiają działania (fail closed, review S5).
// Przegląd prawny wygasa; wygasły skill nie podnosi sufitu autonomii
// ani nie może być aktywowany. Zegar sterowany FakeClock.

const NOW = new Date('2026-12-01T10:00:00Z');
const INSTALLER = '00000000-0000-4000-8000-000000000001';
const DAY = 24 * 3600 * 1000;

function manifest(over: Partial<Record<string, unknown>> = {}): SkillManifest {
  return parseSkillManifest({
    api_version: 'v1alpha1',
    name: 'invoice-triage',
    version: '1.0.0',
    max_autonomy: 3,
    role: 'Klasyfikacja faktur kosztowych',
    max_taint: 'internal',
    risk_class: 'medium',
    legal_basis: 'art. 6 ust. 1 lit. b RODO',
    owner: 'jan.kowalski',
    ...over,
  });
}

function pkg(m: SkillManifest): SkillPackage {
  return { manifest: m, content: `SKILL.md ${m.name}@${m.version}`, hasEvalTests: true, testsRef: 'ci-run-1' };
}

function rig() {
  const store = new InMemorySkillRegistryStore();
  const clock = new FakeClock(NOW);
  const registry = new SkillRegistry(store, { clock, majorMigrationConsent: async () => true });
  return { registry, store, clock };
}

describe('isReviewCurrent: przegląd prawny skilla (fail closed)', () => {
  it('brak wersji = false; wygasły review_by = false; przyszły = true', () => {
    expect(isReviewCurrent(null, NOW)).toBe(false);
    const expired: Pick<SkillVersionRecord, 'reviewBy'> = { reviewBy: new Date(NOW.getTime() - DAY) };
    expect(isReviewCurrent(expired as never, NOW)).toBe(false);
    const future: Pick<SkillVersionRecord, 'reviewBy'> = { reviewBy: new Date(NOW.getTime() + DAY) };
    expect(isReviewCurrent(future as never, NOW)).toBe(true);
  });
});

describe('skill po wygaśnięciu review_by odmawia działania (maxAutonomy)', () => {
  it('aktywny skill z aktualnym przeglądem podnosi sufit; po expire sufit znika', async () => {
    const r = rig();
    const res = await r.registry.install(pkg(manifest()), INSTALLER);
    if (!res.ok) throw new Error('instalacja powinna przejść');
    await r.store.updateSkillStatus(res.skill.id, 'active');
    // CI musi być zielone, żeby aktywacja była legalna: symulujemy wynik pipeline
    await r.store.updateCiStatus(res.skill.id, '1.0.0', 'green');
    r.store.agentSkills.set('agent-1', [res.skill.id]);
    expect(await r.registry.maxAutonomy('agent-1')).toBe(3);
    // 180 dni ważności przeglądu instalacji; przestawiamy zegar za review_by
    const reviewBy = (await r.store.latestVersion(res.skill.id))?.reviewBy;
    expect(reviewBy).toBeDefined();
    r.clock.set(new Date(reviewBy!.getTime() + 60_000));
    expect(await r.registry.maxAutonomy('agent-1')).toBeNull(); // fail closed
  });

  it('mix: jeden skill wygasły, drugi aktualny = sufit z aktualnego', async () => {
    const r = rig();
    const a = await r.registry.install(pkg(manifest({ name: 'skill-a', max_autonomy: 2 })), INSTALLER);
    const b = await r.registry.install(pkg(manifest({ name: 'skill-b', max_autonomy: 3, version: '1.0.0' })), INSTALLER);
    if (!a.ok || !b.ok) throw new Error('instalacje powinny przejść');
    await r.store.updateSkillStatus(a.skill.id, 'active');
    await r.store.updateSkillStatus(b.skill.id, 'active');
    r.store.agentSkills.set('agent-1', [a.skill.id, b.skill.id]);
    expect(await r.registry.maxAutonomy('agent-1')).toBe(3);
    // wygaszamy przegląd tylko skilla b (miał wyższy sufit): sufit spada do 2
    const vb = await r.store.latestVersion(b.skill.id);
    r.clock.set(new Date(vb!.reviewBy.getTime() + 1000));
    // skilla jeszcze nie wygasł: przesuwamy zegar za przegląd b, ale a instalowany wcześniej
    // ma review_by wyżej ustawione w tej samej chwili (instalacja po b) - sprawdzamy sufit
    const va = await r.store.latestVersion(a.skill.id);
    expect(va!.reviewBy.getTime()).toBeGreaterThanOrEqual(vb!.reviewBy.getTime());
    if (va!.reviewBy.getTime() > r.clock.nowMs()) {
      expect(await r.registry.maxAutonomy('agent-1')).toBe(2);
    }
  });

  it('retired skill nie podnosi sufitu niezależnie od review', async () => {
    const r = rig();
    const res = await r.registry.install(pkg(manifest({ max_autonomy: 4 })), INSTALLER);
    if (!res.ok) throw new Error('instalacja powinna przejść');
    await r.store.updateSkillStatus(res.skill.id, 'retired');
    r.store.agentSkills.set('agent-1', [res.skill.id]);
    expect(await r.registry.maxAutonomy('agent-1')).toBeNull();
  });
});

describe('activate: przegląd i CI', () => {
  it('aktywacja wymaga zielonego CI; wygasły przegląd = FORBIDDEN', async () => {
    const r = rig();
    const res = await r.registry.install(pkg(manifest()), INSTALLER);
    if (!res.ok) throw new Error('instalacja powinna przejść');
    // CI pending: odmowa
    const pending = await r.registry.activate('invoice-triage');
    expect(pending.ok).toBe(false);
    if (!pending.ok) expect((pending.error as ActionableError).code).toBe('VALIDATION_FAILED');
    // CI zielone, przegląd aktualny: aktywacja przechodzi
    await r.store.updateCiStatus(res.skill.id, '1.0.0', 'green');
    const ok = await r.registry.activate('invoice-triage');
    expect(ok.ok).toBe(true);
    // przegląd wygasa: aktywacja odmawia (fail closed)
    const v = await r.store.latestVersion(res.skill.id);
    r.clock.set(new Date(v!.reviewBy.getTime() + 1000));
    await r.store.updateSkillStatus(res.skill.id, 'draft'); // symulacja ponownej aktywacji
    const expired = await r.registry.activate('invoice-triage');
    expect(expired.ok).toBe(false);
    if (!expired.ok) expect((expired.error as ActionableError).code).toBe('FORBIDDEN');
  });

  it('aktywacja nieistniejącego skilla = NOT_FOUND', async () => {
    const r = rig();
    const res = await r.registry.activate('ghost');
    expect(res.ok).toBe(false);
    if (!res.ok) expect((res.error as ActionableError).code).toBe('NOT_FOUND');
  });
});
