import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { HttpStepReporter } from '../src/clients.js';
import { loadSkillDir, loadSkills } from '../src/skill-loader.js';

// R-06 (F-18, F-19): dowiazania symboliczne w paczce skilla i timeout/redirect w raporcie krokow.
const FM = ['---', 'api_version: v1alpha1', 'name: s-one', 'version: 1.0.0', 'max_autonomy: 1', 'role: r', 'max_taint: internal', 'risk_class: low', 'legal_basis: art. 6', 'owner: o', '---', 'x'].join('\n');
let root = '';
afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('skill-loader: symlinki', () => {
  it('odrzuca symlink wewnatrz paczki (odczyt pliku spoza katalogu)', () => {
    root = mkdtempSync(join(tmpdir(), 'r06-'));
    const dir = join(root, 's-one');
    mkdirSync(dir);
    writeFileSync(join(dir, 'SKILL.md'), FM);
    writeFileSync(join(dir, 'a.eval.ts'), '//');
    writeFileSync(join(root, 'secret.txt'), 'TAJNE');
    symlinkSync(join(root, 'secret.txt'), join(dir, 'leak.txt'));
    expect(() => loadSkillDir(dir)).toThrow(/symboliczne/);
  });

  it('odrzuca symlinkowany katalog paczki w skills/', () => {
    root = mkdtempSync(join(tmpdir(), 'r06-'));
    const real = mkdtempSync(join(tmpdir(), 'r06-real-'));
    writeFileSync(join(real, 'SKILL.md'), FM);
    symlinkSync(real, join(root, 'linked'));
    expect(() => loadSkills(root)).toThrow(/symboliczne/);
    rmSync(real, { recursive: true, force: true });
  });
});

describe('HttpStepReporter', () => {
  it('uzywa timeoutu i zabrania redirectow z tokenem', async () => {
    root = mkdtempSync(join(tmpdir(), 'r06-'));
    const f = vi.fn(async () => new Response('{}', { status: 200 }));
    vi.stubGlobal('fetch', f);
    await new HttpStepReporter('https://core:3000', 'tok').report({ task_id: 't', seq: 1, kind: 'final', label: 'x' });
    const init = (f.mock.calls[0] as unknown as [unknown, RequestInit])[1];
    expect(init.redirect).toBe('error');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    vi.unstubAllGlobals();
  });
});
