import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { GOLDEN_RULES_CATALOG, renderGoldenMatrixMarkdown } from '@acos/contracts';
import {
  ChannelRegistry,
  createChatSandbox,
  createSmsSandbox,
  createVoiceSandbox,
  createWebformSandbox,
} from '../../src/channels/index.js';

// Referencyjny rejestr: ten sam zestaw co w scripts/golden-matrix.mjs.
function referenceRegistry(): ChannelRegistry {
  const r = new ChannelRegistry();
  for (const make of [createSmsSandbox, createChatSandbox, createVoiceSandbox, createWebformSandbox]) r.register(make());
  return r;
}

describe('macierz złotych reguł z ChannelRegistry (T12)', () => {
  it('kolumny kanałów pochodzą z rejestru, a plik w docs jest zgodny z renderem', () => {
    const md = renderGoldenMatrixMarkdown(GOLDEN_RULES_CATALOG, referenceRegistry());
    expect(md).toContain('| chat | sms | voice | webhook |');
    const file = fileURLToPath(new URL('../../../../docs/reports/golden-rules-matrix.md', import.meta.url));
    expect(readFileSync(file, 'utf8')).toBe(md);
  });
});
