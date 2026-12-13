#!/usr/bin/env node
// Z1: macierz pokrycia procesow przez konektory IN/OUT, generowana z manifestow (bez uruchamiania pakietow).
// Uzycie: node scripts/connectors-matrix.mjs [--check]  (--check: porownuje z docs/connectors/MACIERZ-PROCESOW.md)
import { readdirSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';

const root = new URL('..', import.meta.url).pathname;
const OUT = join(root, 'docs/connectors/MACIERZ-PROCESOW.md');

function walk(dir, pred, acc = []) {
  if (!existsSync(dir)) return acc;
  for (const n of readdirSync(dir)) {
    if (n === 'node_modules' || n === 'dist') continue;
    const p = join(dir, n);
    if (statSync(p).isDirectory()) walk(p, pred, acc);
    else if (pred(p)) acc.push(p);
  }
  return acc;
}

const processes = readdirSync(join(root, 'processes')).filter((f) => f.endsWith('.yaml')).map((f) => f.replace(/\.yaml$/, '')).sort();

const files = [
  ...walk(join(root, 'packages/connectors'), (p) => /\/src\/(?:.*\/)?manifest\.ts$/.test(p) && !p.includes('/sdk/') && !p.includes('/test/')),
  ...walk(join(root, 'apps/core/src/channels/adapters'), (p) => /manifest\.ts$/.test(p)),
].sort();

const manifests = [];
for (const f of files) {
  const src = readFileSync(f, 'utf8');
  const key = /\bkey:\s*'([^']+)'/.exec(src)?.[1];
  const direction = /\bdirection:\s*'([^']+)'/.exec(src)?.[1];
  const procs = /\bprocesses:\s*\[([^\]]*)\]/.exec(src)?.[1];
  if (!key || !procs === undefined) continue;
  const list = [...(procs ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
  manifests.push({ key, direction: direction ?? '?', processes: list, file: relative(root, f) });
}
manifests.sort((a, b) => a.key.localeCompare(b.key));

const unknown = manifests.flatMap((m) => m.processes.filter((p) => !processes.includes(p)).map((p) => `${m.key}: ${p}`));
if (unknown.length) { console.error('Nieznane procesy w manifestach:\n' + unknown.join('\n')); process.exit(1); }

const lines = [];
lines.push('# Macierz pokrycia procesów przez konektory IN/OUT', '');
lines.push('Plik generowany: `node scripts/connectors-matrix.mjs`. Nie edytuj ręcznie.', '');
lines.push(`Procesów: ${processes.length}. Konektorów z manifestem: ${manifests.length}.`);
lines.push('Status wszystkich konektorów: zbudowany wg dokumentacji, niezweryfikowany na żywo.', '');
lines.push('## Proces -> konektory', '', '| Proces | Konektory | Luka |', '|---|---|---|');
let gaps = 0;
for (const p of processes) {
  const ks = manifests.filter((m) => m.processes.includes(p)).map((m) => `${m.key} (${m.direction})`);
  if (!ks.length) gaps++;
  lines.push(`| ${p} | ${ks.join(', ') || '-'} | ${ks.length ? '' : 'tak'} |`);
}
lines.push('', `Procesy bez konektora (luka): ${gaps} z ${processes.length}.`, '');
lines.push('## Konektor -> procesy', '', '| Konektor | Kierunek | Procesy |', '|---|---|---|');
for (const m of manifests) lines.push(`| ${m.key} | ${m.direction} | ${m.processes.join(', ') || '-'} |`);
lines.push('');
const text = lines.join('\n');

if (process.argv.includes('--check')) {
  const cur = existsSync(OUT) ? readFileSync(OUT, 'utf8') : '';
  if (cur !== text) { console.error('MACIERZ-PROCESOW.md nieaktualna: uruchom node scripts/connectors-matrix.mjs'); process.exit(1); }
  console.log('OK');
} else {
  writeFileSync(OUT, text);
  console.log(`Zapisano ${relative(root, OUT)} (${manifests.length} konektorow, ${gaps} luk)`);
}
