// Generuje i sprawdza macierz dział x kanał x reguła (wymaga wcześniejszego `pnpm -r build`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GOLDEN_RULES_CATALOG, renderGoldenMatrixMarkdown } from '../packages/contracts/dist/index.js';
import {
  ChannelRegistry,
  createChatSandbox,
  createSmsSandbox,
  createVoiceSandbox,
  createWebformSandbox,
} from '../apps/core/dist/channels/index.js';

// Kolumny kanałów pochodzą z rejestru kanałów (OIC-T08); referencyjny zestaw adapterów sandbox, bez sieci i bez env.
const registry = new ChannelRegistry();
for (const make of [createSmsSandbox, createChatSandbox, createVoiceSandbox, createWebformSandbox]) registry.register(make());

const target = fileURLToPath(new URL('../docs/reports/golden-rules-matrix.md', import.meta.url));
const generated = renderGoldenMatrixMarkdown(GOLDEN_RULES_CATALOG, registry);
const mode = process.argv[2];

if (mode === 'gen') {
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, generated);
  console.log('golden:matrix: zapisano', target);
} else if (mode === 'check') {
  if (!existsSync(target) || readFileSync(target, 'utf8') !== generated) {
    console.error('golden:matrix: macierz rozjechana, uruchom `pnpm golden:matrix`');
    process.exit(1);
  }
  console.log('golden:matrix: OK');
} else {
  console.error('użycie: golden-matrix.mjs gen|check');
  process.exit(2);
}
