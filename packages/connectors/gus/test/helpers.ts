import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RecordedExchange } from '@acos/connector-sdk';

const dir = dirname(fileURLToPath(import.meta.url));

export function loadSession(): RecordedExchange[] {
  return JSON.parse(readFileSync(join(dir, 'fixtures', 'session.json'), 'utf8')) as RecordedExchange[];
}
