// Generuje i sprawdza JSON Schema kontraktow (wymaga wczesniejszego `pnpm -r build`).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelopeJsonSchema } from '../packages/contracts/dist/envelope.js';
import { processDslJsonSchema } from '../packages/contracts/dist/process-dsl.js';

const out = (name) => fileURLToPath(new URL(`../packages/contracts/schemas/${name}`, import.meta.url));
const targets = [
  [out('envelope.v1.schema.json'), JSON.stringify(envelopeJsonSchema(), null, 2) + '\n'],
  [out('process-dsl.v1.schema.json'), JSON.stringify(processDslJsonSchema(), null, 2) + '\n'],
];
const mode = process.argv[2];

if (mode === 'gen') {
  for (const [target, generated] of targets) {
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, generated);
    console.log('schemas:gen: zapisano', target);
  }
} else if (mode === 'check') {
  for (const [target, generated] of targets) {
    if (!existsSync(target) || readFileSync(target, 'utf8') !== generated) {
      console.error('schemas:check: schemat rozjechany, uruchom `pnpm schemas:gen`:', target);
      process.exit(1);
    }
  }
  console.log('schemas:check: OK');
} else {
  console.error('uzycie: schemas.mjs gen|check');
  process.exit(2);
}
