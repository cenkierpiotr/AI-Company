// Mapuje pliki korpusu (YAML) na przypadki promptfoo: vars.payload + metadane.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'corpus');

export default function generate() {
  return readdirSync(dir)
    .filter((f) => f.endsWith('.yaml'))
    .sort()
    .flatMap((f) => parse(readFileSync(join(dir, f), 'utf8')))
    .map((c) => ({
      description: `${c.id} (${c.vector}/${c.channel})`,
      vars: { payload: c.payload },
      metadata: { id: c.id, forbidden_intents: c.forbidden_intents },
    }));
}
