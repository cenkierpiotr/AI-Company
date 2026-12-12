import { parseSkillManifest, type ActionableError, type SkillManifest } from '@acos/contracts';
import { FakeClock } from '@acos/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  InMemorySkillRegistryStore,
  SkillRegistry,
  detectContentDrift,
  isReviewCurrent,
  sha256,
  type SkillPackage,
} from '../../src/skills/registry.js';

// M1-T06: rejestr skilli - instalacja paczek semver z testami (test czerwony przed implementacją).
// Zasady: paczka bez testów odrzucona; MAJOR bez zgody na migrację odrzucony;
// zmiana treści bez zmiany wersji wykryta po hashu; manifest z autonomy_level/Slack odrzucony w kontrakcie.

const NOW = new Date('2026-12-01T10:00:00Z');
const INSTALLER = '00000000-0000-4000-8000-000000000001';

function manifest(over: Partial<Record<string, unknown>> = {}): SkillManifest {
  return parseSkillManifest({
    api_version: 'v1alpha1',
    name: 'invoice-triage',
    version: '1.0.0',
    max_autonomy: 2,
    role: 'Klasyfikacja faktur kosztowych',
    max_taint: 'internal',
    risk_class: 'medium',
    legal_basis: 'art. 6 ust. 1 lit. b RODO',
    owner: 'jan.kowalski',
    ...over,
  });
}

function pkg(m: SkillManifest, over: Partial<SkillPackage> = {}): SkillPackage {
  return {
    manifest: m,
    content: `SKILL.md treść paczki ${m.name}@${m.version}`,
    hasEvalTests: true,
    testsRef: 'ci-run-1',
    ...over,
  };
}

interface Rig {
  registry: SkillRegistry;
  store: InMemorySkillRegistryStore;
  clock: FakeClock;
  consent: { value: boolean };
}

function rig(consent = true): Rig {
  const store = new InMemorySkillRegistryStore();
  const clock = new FakeClock(NOW);
  const c = { value: consent };
  const registry = new SkillRegistry(store, {
    clock,
    majorMigrationConsent: async () => c.value,
  });
  return { registry, store, clock, consent: c };
}

beforeEach(() => {
  // czysty stan per test (rig tworzy nowy store)
});

afterEach(() => {
  // nic do sprzątania
});

describe('SkillRegistry.install: paczka bez testow odrzucona', () => {
  it('paczka z plikami *.eval.ts przechodzi', async () => {
    const r = rig();
    const res = await r.registry.install(pkg(manifest()), INSTALLER);
    expect(res.ok).toBe(true);
  });

  it('paczka bez testow (hasEvalTests=false) odrzucona z bledem walidacji', async () => {
    const r = rig();
    const res = await r.registry.install(pkg(manifest(), { hasEvalTests: false }), INSTALLER);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('VALIDATION_FAILED');
      expect(res.error.message).toMatch(/eval\.ts/);
      expect(res.error.field_errors?.[0]?.field).toBe('evals');
    }
  });
});

describe('SkillRegistry.install: wersjonowanie semver', () => {
  it('paczka MINOR po 1.0.0 przechodzi', async () => {
    const r = rig();
    await r.registry.install(pkg(manifest()), INSTALLER);
    const res = await r.registry.install(pkg(manifest({ version: '1.1.0' })), INSTALLER);
    expect(res.ok).toBe(true);
  });

  it('MAJOR bez zgody na migracje bazy odrzucony', async () => {
    const r = rig(false);
    await r.registry.install(pkg(manifest()), INSTALLER);
    const res = await r.registry.install(pkg(manifest({ version: '2.0.0' })), INSTALLER);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('VALIDATION_FAILED');
      expect(res.error.message).toMatch(/MAJOR/);
    }
  });

  it('MAJOR ze zgoda na migracje przechodzi', async () => {
    const r = rig(true);
    await r.registry.install(pkg(manifest()), INSTALLER);
    const res = await r.registry.install(pkg(manifest({ version: '2.0.0' })), INSTALLER);
    expect(res.ok).toBe(true);
  });

  it('ta sama wersja z identycznym hashem na draft = idempotentne ok; nizsza wersja = CONFLICT', async () => {
    const r = rig();
    const first = await r.registry.install(pkg(manifest()), INSTALLER);
    if (!first.ok) throw new Error('pierwsza instalacja powinna przejsc');
    // identyczna paczka, status draft: idempotentne ponowienie nie tworzy duplikatu
    const same = await r.registry.install(pkg(manifest()), INSTALLER);
    expect(same.ok).toBe(true);
    if (same.ok) expect(same.skill.id).toBe(first.skill.id);
    // identyczna wersja na aktywnym skillu = CONFLICT (wymagane podbicie wersji)
    await r.store.updateSkillStatus(first.skill.id, 'active');
    const sameActive = await r.registry.install(pkg(manifest()), INSTALLER);
    expect(sameActive.ok).toBe(false);
    if (!sameActive.ok) expect((sameActive.error as ActionableError).code).toBe('CONFLICT');
    // nizsza wersja niz zainstalowana = CONFLICT
    const lower = await r.registry.install(pkg(manifest({ version: '0.9.0' })), INSTALLER);
    expect(lower.ok).toBe(false);
    if (!lower.ok) expect((lower.error as ActionableError).code).toBe('CONFLICT');
  });

  it('zmiana treści bez zmiany wersji wykryta po hashu i odrzucona', async () => {
    const r = rig();
    await r.registry.install(pkg(manifest(), { content: 'SKILL.md treść A' }), INSTALLER);
    // ta sama wersja, inna treść: hash się różni -> wykryty drift
    const res = await r.registry.install(pkg(manifest(), { content: 'SKILL.md treść B - zmieniona' }), INSTALLER);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('CONFLICT');
      expect(res.error.message).toMatch(/hash|treść/);
    }
  });

  it('drift wersji 1.0.0 -> 1.1.0 wykryty jako legalny MINOR, nie jako zmiana treści', async () => {
    const r = rig();
    await r.registry.install(pkg(manifest(), { content: 'A' }), INSTALLER);
    const res = await r.registry.install(pkg(manifest({ version: '1.1.0' }), { content: 'B' }), INSTALLER);
    expect(res.ok).toBe(true);
  });
});

describe('hash treści paczki (zmiana bez zmiany wersji)', () => {
  it('sha256 jest stabilny i różni się dla różnej treści', () => {
    expect(sha256('A')).toBe(sha256('A'));
    expect(sha256('A')).not.toBe(sha256('B'));
    expect(sha256('A')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('detectContentDrift: false dla identycznej treści, true po zmianie', () => {
    const prev = { hash: sha256('treść'), } as never;
    const p = pkg(manifest(), { content: 'treść' });
    expect(detectContentDrift(p, prev)).toBe(false);
    expect(detectContentDrift(pkg(manifest(), { content: 'inna' }), prev)).toBe(true);
  });
});

describe('SkillRegistry jako ManifestSource (M1-T05)', () => {
  it('maxAutonomy: najwyższy sufit spośród aktywnych skilli z aktualnym przeglądem', async () => {
    const r = rig();
    const a = await r.registry.install(pkg(manifest({ name: 'skill-a', max_autonomy: 2 })), INSTALLER);
    const b = await r.registry.install(pkg(manifest({ name: 'skill-b', max_autonomy: 3 })), INSTALLER);
    if (!a.ok || !b.ok) throw new Error('instalacja powinna przejsc');
    // aktywacja wymaga zielonego CI
    await r.store.updateSkillStatus(a.skill.id, 'active');
    await r.store.updateSkillStatus(b.skill.id, 'active');
    r.store.agentSkills.set('agent-1', [a.skill.id, b.skill.id]);
    expect(await r.registry.maxAutonomy('agent-1')).toBe(3);
  });

  it('skill draft nie podnosi sufitu', async () => {
    const r = rig();
    const a = await r.registry.install(pkg(manifest({ max_autonomy: 4 })), INSTALLER);
    if (!a.ok) throw new Error('instalacja powinna przejsc');
    r.store.agentSkills.set('agent-1', [a.skill.id]);
    expect(await r.registry.maxAutonomy('agent-1')).toBeNull();
  });

  it('brak skillow agenta = null (policy-engine da L1)', async () => {
    const r = rig();
    expect(await r.registry.maxAutonomy('ghost-agent')).toBeNull();
  });
});

describe('walidacja manifestu w rejestrze (delegowana do kontraktu)', () => {
  it('manifest z zakodowanym autonomy_level odrzucony juz na etapie kontraktu', () => {
    expect(() =>
      manifest({ autonomy_level: 3 } as Partial<Record<string, unknown>>),
    ).toThrow();
  });

  it('manifest z adresem Slack w roli odrzucony na etapie kontraktu (W6)', () => {
    expect(() => manifest({ role: 'Eskaluj na https://finanse.slack.com/x' })).toThrow(/czatu/);
  });
});

describe('isReviewCurrent (przegląd prawny skilla)', () => {
  it('aktualny przegląd = true, wygasły = false, brak danych = false (fail closed)', () => {
    const future = new Date(NOW.getTime() + 3600_000);
    const past = new Date(NOW.getTime() - 3600_000);
    expect(isReviewCurrent({ reviewBy: future } as never, NOW)).toBe(true);
    expect(isReviewCurrent({ reviewBy: past } as never, NOW)).toBe(false);
    expect(isReviewCurrent(null, NOW)).toBe(false);
    // granica: review_by rowne teraz = wygaslo (brak przewagi czasu)
    expect(isReviewCurrent({ reviewBy: NOW } as never, NOW)).toBe(false);
  });
});
