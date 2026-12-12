import { describe, expect, it } from 'vitest';
import {
  FORBIDDEN_MANIFEST_KEYS,
  compareSemver,
  isMajorBump,
  parseSemver,
  parseSkillManifest,
} from '../src/skill-manifest.js';

const VALID = {
  api_version: 'v1alpha1',
  name: 'invoice-triage',
  version: '1.0.0',
  max_autonomy: 2,
  role: 'Klasyfikacja faktur kosztowych',
  description: 'Triage faktur do dzialu finansow',
  max_taint: 'internal',
  risk_class: 'medium',
  legal_basis: 'art. 6 ust. 1 lit. b RODO',
  owner: 'jan.kowalski',
};

describe('parseSkillManifest: manifest skilla (M1-T06)', () => {
  it('przepuszcza poprawny manifest', () => {
    const m = parseSkillManifest(VALID);
    expect(m.name).toBe('invoice-triage');
    expect(m.max_autonomy).toBe(2);
    expect(m.legal_basis).toBe('art. 6 ust. 1 lit. b RODO');
  });

  it('max_autonomy obowiązkowe: brak pola = odrzucenie (domyślne 1 dopiero przy instalacji)', () => {
    const noAutonomy: Record<string, unknown> = { ...VALID };
    delete noAutonomy['max_autonomy'];
    expect(() => parseSkillManifest(noAutonomy)).toThrow();
  });

  it('max_autonomy poza 1-4 odrzucone', () => {
    expect(() => parseSkillManifest({ ...VALID, max_autonomy: 0 })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, max_autonomy: 5 })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, max_autonomy: 2.5 })).toThrow();
  });

  it('wersja semver X.Y.Z obowiązkowa', () => {
    expect(() => parseSkillManifest({ ...VALID, version: '1.0' })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, version: 'v1.0.0' })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, version: '1.0.0-rc1' })).toThrow();
  });

  it('review W6: pole autonomy_level zakodowane w manifeście odrzucone', () => {
    expect(() => parseSkillManifest({ ...VALID, autonomy_level: 2 })).toThrow(/autonomy_level|Unrecognized/i);
  });

  it('review W6: pole slack i pola eskalacji odrzucone', () => {
    expect(() => parseSkillManifest({ ...VALID, slack: '#finanse' })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, escalations: ['slack://finanse'] })).toThrow();
    expect(() => parseSkillManifest({ ...VALID, webhook_url: 'https://hooks.slack.com/x' })).toThrow();
  });

  it('review W6: adres czatu w dowolnym polu tekstowym odrzucony', () => {
    expect(() => parseSkillManifest({ ...VALID, role: 'Eskaluj na https://finanse.slack.com/archives/x' })).toThrow(/czatu/i);
    expect(() => parseSkillManifest({ ...VALID, description: 'Wysylka na telegram https://t.me/abc' })).toThrow(/czatu/i);
    expect(() => parseSkillManifest({ ...VALID, legal_basis: 'zwolka; patrz teams.microsoft.com/c/kanal' })).toThrow(/czatu/i);
  });

  it('nieznane pola odrzucone (strict schema)', () => {
    expect(() => parseSkillManifest({ ...VALID, extra: 'cos' })).toThrow();
  });

  it('lista zakazanych pol pokrywa autonomie i eskalacje (dokumentacja reguly W6)', () => {
    expect(FORBIDDEN_MANIFEST_KEYS).toContain('autonomy_level');
    expect(FORBIDDEN_MANIFEST_KEYS).toContain('slack');
    expect(FORBIDDEN_MANIFEST_KEYS).toContain('webhook_url');
  });
});

describe('semver (paczki skilli)', () => {
  it('parseSemver zwraca trojke liczb', () => {
    expect(parseSemver('2.11.3')).toEqual([2, 11, 3]);
    expect(() => parseSemver('2.11')).toThrow();
  });

  it('compareSemver porownuje major, minor, patch', () => {
    expect(compareSemver('1.0.0', '1.0.1')).toBeLessThan(0);
    expect(compareSemver('1.2.0', '1.10.0')).toBeLessThan(0);
    expect(compareSemver('2.0.0', '1.99.99')).toBeGreaterThan(0);
    expect(compareSemver('1.0.0', '1.0.0')).toBe(0);
  });

  it('isMajorBump wykrywa tylko podbicie MAJOR', () => {
    expect(isMajorBump('1.4.2', '2.0.0')).toBe(true);
    expect(isMajorBump('1.4.2', '1.5.0')).toBe(false);
    expect(isMajorBump('1.4.2', '1.4.3')).toBe(false);
  });
});
