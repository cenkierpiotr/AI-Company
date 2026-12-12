import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { extractFrontMatter, loadSkillDir, toSkillPackage } from '../src/skill-loader.js';

// M1-T06: loader paczek skilli (skills/<nazwa>/SKILL.md + schemas + *.eval.ts).
// Testy (*.eval.ts) są obowiązkowe: brak = odrzucenie paczki.
// Manifest z front matter YAML; pola zakazane (autonomy_level, adresy czatów) odrzucone.

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'skill-loader-'));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const VALID_FRONT_MATTER = [
  '---',
  'api_version: v1alpha1',
  'name: invoice-triage',
  'version: 1.0.0',
  'max_autonomy: 2',
  'role: Klasyfikacja faktur kosztowych',
  'max_taint: internal',
  'risk_class: medium',
  'legal_basis: art. 6 ust. 1 lit. b RODO',
  'owner: jan.kowalski',
  '---',
  '',
  '# Invoice triage',
  'Klasyfikuje faktury do kont księgowych.',
].join('\n');

function writeSkill(over: { frontMatter?: string; files?: Array<[string, string]> } = {}): string {
  const dir = join(root, 'invoice-triage');
  mkdirSync(join(dir, 'schemas'), { recursive: true });
  writeFileSync(join(dir, 'SKILL.md'), over.frontMatter ?? VALID_FRONT_MATTER);
  writeFileSync(join(dir, 'schemas', 'input.ts'), 'export type Input = { kwota: number };\n');
  writeFileSync(join(dir, 'triage.eval.ts'), '// eval: klasyfikacja faktur\n');
  for (const [rel, content] of over.files ?? []) {
    mkdirSync(join(dir, rel, '..'), { recursive: true });
    writeFileSync(join(dir, rel), content);
  }
  return dir;
}

describe('extractFrontMatter', () => {
  it('parsuje klucze i wartości z bloku YAML', () => {
    const fm = extractFrontMatter(VALID_FRONT_MATTER);
    expect(fm['name']).toBe('invoice-triage');
    expect(fm['max_autonomy']).toBe('2'); // tekstowo; loader konwertuje
    expect(fm['role']).toBe('Klasyfikacja faktur kosztowych');
  });

  it('brak bloku front matter = błąd', () => {
    expect(() => extractFrontMatter('# Tylko nagłówek\n')).toThrow(/front matter/i);
  });

  it('niepoprawna linia YAML = błąd (fail closed)', () => {
    const bad = VALID_FRONT_MATTER.replace('role: Klasyfikacja', '  zła [linia]] bez dwukropka');
    expect(() => extractFrontMatter(bad)).toThrow();
  });

  it('linie komentarzy i puste pomijane', () => {
    const md = ['---', '# komentarz', '', 'name: x-skill', '---', 'treść'].join('\n');
    const fm = extractFrontMatter(md);
    expect(fm['name']).toBe('x-skill');
    expect(Object.keys(fm)).toEqual(['name']);
  });
});

describe('loadSkillDir', () => {
  it('ładuje poprawną paczkę: manifest, testy, treść', () => {
    const dir = writeSkill();
    const loaded = loadSkillDir(dir);
    expect(loaded.manifest.name).toBe('invoice-triage');
    expect(loaded.manifest.max_autonomy).toBe(2); // konwersja tekstu na liczbę
    expect(loaded.hasEvalTests).toBe(true);
    expect(loaded.files).toContain('triage.eval.ts');
    expect(loaded.content).toContain('### SKILL.md');
    expect(loaded.content).toContain('### schemas/input.ts');
    expect(loaded.content).toContain('### triage.eval.ts');
  });

  it('brak SKILL.md = błąd', () => {
    const dir = join(root, 'empty');
    mkdirSync(dir);
    expect(() => loadSkillDir(dir)).toThrow(/SKILL\.md/);
  });

  it('brak plików *.eval.ts = błąd (testy obowiązkowe)', () => {
    const dir = join(root, 'no-evals');
    mkdirSync(join(dir, 'schemas'), { recursive: true });
    writeFileSync(
      join(dir, 'SKILL.md'),
      VALID_FRONT_MATTER.replace('name: invoice-triage', 'name: no-evals'),
    );
    writeFileSync(join(dir, 'schemas', 'input.ts'), 'export type Input = { kwota: number };\n');
    expect(() => loadSkillDir(dir)).toThrow(/eval\.ts/);
  });

  it('zmiana treści pliku zmienia content (hash wykryje drift)', () => {
    const dir = writeSkill();
    const before = loadSkillDir(dir).content;
    writeFileSync(join(dir, 'triage.eval.ts'), '// eval: zmieniona treść\n');
    const after = loadSkillDir(dir).content;
    expect(before).not.toBe(after);
  });

  it('manifest z zakodowanym autonomy_level = odrzucenie (W6)', () => {
    const dir = writeSkill({
      frontMatter: VALID_FRONT_MATTER.replace('name: invoice-triage', 'name: bad-autonomy').replace(
        'max_autonomy: 2',
        'max_autonomy: 2\nautonomy_level: 3',
      ),
    });
    expect(() => loadSkillDir(dir)).toThrow();
  });

  it('manifest z adresem Slack w roli = odrzucenie (W6)', () => {
    const dir = writeSkill({
      frontMatter: VALID_FRONT_MATTER.replace(
        'role: Klasyfikacja faktur kosztowych',
        'role: Eskaluj na https://finanse.slack.com/x',
      ),
    });
    expect(() => loadSkillDir(dir)).toThrow(/czatu/i);
  });

  it('front matter z CRLF parsowany tak samo', () => {
    const dir = writeSkill({ frontMatter: VALID_FRONT_MATTER.replace(/\n/g, '\r\n') });
    expect(loadSkillDir(dir).manifest.name).toBe('invoice-triage');
  });
});

describe('toSkillPackage', () => {
  it('buduje SkillPackage z testsRef dla rejestru', () => {
    const dir = writeSkill();
    const p = toSkillPackage(dir, 'ci-run-42');
    expect(p.manifest.name).toBe('invoice-triage');
    expect(p.testsRef).toBe('ci-run-42');
    expect(p.hasEvalTests).toBe(true);
    expect(p.content).toContain('### triage.eval.ts');
  });
});
