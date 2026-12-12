import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { RecordedExchange } from '@acos/connector-sdk';
import type { ParsedInvoice } from '../src/index.js';

const dir = join(dirname(fileURLToPath(import.meta.url)), 'fixtures');

export type ExpectedMap = Record<string, { file: string; parsed: ParsedInvoice }>;

export function loadExpected(): ExpectedMap {
  return JSON.parse(readFileSync(join(dir, 'expected.json'), 'utf8')) as ExpectedMap;
}

export function loadXml(file: string): string {
  return readFileSync(join(dir, 'fa3', file), 'utf8');
}

export function loadSession(): RecordedExchange[] {
  return JSON.parse(readFileSync(join(dir, 'recordings', 'session.json'), 'utf8')) as RecordedExchange[];
}
