import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

// Kontrola statyczna: modul zdjec nie moze uzywac automatyzacji przegladarki (ADR-0013 p.2).
const FORBIDDEN = /\b(playwright|playwright-core|puppeteer|chromium\.launch|selenium-webdriver)\b/i;

export function findBrowserAutomation(source: string): string | undefined {
  return FORBIDDEN.exec(source)?.[0];
}

export function scanDirForBrowserAutomation(dir: string, skip: readonly string[] = ['static-check.ts']): { file: string; match: string }[] {
  const hits: { file: string; match: string }[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.ts') || skip.includes(f)) continue;
    const m = findBrowserAutomation(readFileSync(join(dir, f), 'utf8'));
    if (m) hits.push({ file: f, match: m });
  }
  return hits;
}
