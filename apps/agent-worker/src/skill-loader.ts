import { parseSkillManifest, type SkillManifest } from '@acos/contracts';
import { lstatSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SkillPackage } from '@acos/core/skills/registry';

// M1-T06: loader paczek skilli z katalogu skills/<nazwa>/ w agent-workerze.
// Format paczki: SKILL.md (front matter YAML jako manifest), schemas/*.ts, *.eval.ts.
// Testy (*.eval.ts) są obowiązkowe; ich brak to atrybut paczki hasEvalTests=false,
// który rejestr w core odrzuca przy instalacji.

export interface LoadedSkillDir {
  manifest: SkillManifest;
  /** Deterministyczny zrzut treści paczki: SKILL.md + schemas + evals, posortowane po ścieżce. */
  content: string;
  hasEvalTests: boolean;
  /** Lista plików paczki (relatywna ścieżka), do diagnostyki i testów. */
  files: string[];
}

/** Odczyt jednego pliku; brak pliku to błąd (paczka deklaruje treść, która musi istnieć). */
function readIfExists(path: string): string | null {
  try {
    return readFileSync(path, 'utf8');
  } catch {
    return null;
  }
}

function listFiles(dir: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const e of readdirSync(dir)) {
    const rel = prefix ? `${prefix}/${e}` : e;
    const st = lstatSync(join(dir, e));
    // R-08: dowiazania symboliczne w paczce moga wskazywac poza katalog (odczyt dowolnego pliku) lub tworzyc petle.
    if (st.isSymbolicLink()) throw new Error(`Paczka skilla zawiera dowiazanie symboliczne: ${rel}.`);
    if (st.isDirectory()) out.push(...listFiles(join(dir, e), rel));
    else out.push(rel);
  }
  return out.sort();
}

/**
 * Wyciąga manifest z front matter SKILL.md (blok YAML pomiędzy liniami ---).
 * Brak front matter lub niepoprawny YAML = błąd (fail closed, nic nie zgadujemy).
 */
export function extractFrontMatter(md: string): Record<string, unknown> {
  const m = /^---\r?\n([\s\S]*?)\r?\n---/.exec(md);
  if (!m) throw new Error('SKILL.md nie zawiera bloku front matter (--- yaml ---).');
  // Minimalny parser YAML dla manifestu: klucz: wartość, bez zagnieżdżeń.
  const out: Record<string, unknown> = {};
  for (const line of m[1]!.split(/\r?\n/)) {
    if (line.trim() === '' || line.trim().startsWith('#')) continue;
    const kv = /^([a-z_]+):\s*(.*)$/.exec(line);
    if (!kv) throw new Error(`Front matter SKILL.md: niepoprawna linia "${line}".`);
    out[kv[1]!] = kv[2]!.trim();
  }
  return out;
}

/** Ładuje paczkę skilla z katalogu skills/<nazwa>/; waliduje manifest i obowiązkowe testy. */
export function loadSkillDir(dir: string): LoadedSkillDir {
  const skillMd = readIfExists(join(dir, 'SKILL.md'));
  if (skillMd === null) throw new Error(`Brak SKILL.md w ${dir}.`);
  const rawManifest = extractFrontMatter(skillMd);
  // max_autonomy i pola liczbowe z YAML przychodzą jako tekst; konwertujemy przed walidacją.
  const manifest = parseSkillManifest(normalizeManifestTypes(rawManifest));

  const files = listFiles(dir);
  const evals = files.filter((f) => f.endsWith('.eval.ts'));
  const schemas = files.filter((f) => f.startsWith('schemas/') && f.endsWith('.ts'));
  if (evals.length === 0) {
    throw new Error(`Paczka skilla ${manifest.name} nie zawiera testów (*.eval.ts); paczka jest niepoprawna.`);
  }
  // Treść do hashowania: wszystkie pliki, posortowane, ścieżka + treść (zmiana każdego pliku zmienia hash).
  const content = files
    .map((f) => `### ${f}\n${readFileSync(join(dir, f), 'utf8')}`)
    .join('\n\n');
  return { manifest, content, hasEvalTests: evals.length > 0, files: [...schemas, ...evals] };
}

/** Zamienia tekstowe wartości pól liczbowych z front matter na liczby (YAML w wersji minimalistycznej). */
function normalizeManifestTypes(raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...raw };
  if (typeof out['max_autonomy'] === 'string' && /^\d+$/.test(out['max_autonomy'])) {
    out['max_autonomy'] = Number(out['max_autonomy']);
  }
  return out;
}

/** Ładuje wszystkie paczki z katalogu skills/ (podkatalogi z SKILL.md). */
export function loadSkills(root: string): Array<LoadedSkillDir & { name: string; dir: string }> {
  const out: Array<LoadedSkillDir & { name: string; dir: string }> = [];
  for (const e of readdirSync(root)) {
    const dir = join(root, e);
    const st = lstatSync(dir);
    if (st.isSymbolicLink()) throw new Error(`Katalog skilli zawiera dowiazanie symboliczne: ${e}.`);
    if (!st.isDirectory()) continue;
    if (readIfExists(join(dir, 'SKILL.md')) === null) continue; // nie paczka, pomijamy
    const loaded = loadSkillDir(dir);
    out.push({ ...loaded, name: loaded.manifest.name, dir });
  }
  return out;
}

/** Buduje SkillPackage dla rejestru w core; testsRef identyfikuje uruchomienie testów w CI. */
export function toSkillPackage(dir: string, testsRef: string): SkillPackage {
  const loaded = loadSkillDir(dir);
  return { manifest: loaded.manifest, content: loaded.content, hasEvalTests: loaded.hasEvalTests, testsRef };
}
