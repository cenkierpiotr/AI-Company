import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parse } from 'yaml';

const DIR = resolve(__dirname, '../../../../processes');

describe('processes/*.yaml: unikalnosc identyfikatorow', () => {
  const docs = readdirSync(DIR)
    .filter((f) => f.endsWith('.yaml'))
    .map((f) => {
      const d = parse(readFileSync(resolve(DIR, f), 'utf8')) as { id?: string; name?: string };
      return { file: f, id: d.id, name: d.name };
    });

  it('kazdy proces ma id i nazwe', () => {
    expect(docs.length).toBeGreaterThan(40);
    for (const d of docs) {
      expect(typeof d.id, d.file).toBe('string');
      expect(typeof d.name, d.file).toBe('string');
    }
  });

  it('id procesow sa unikalne (kolizja nadpisuje wiersz process_definitions)', () => {
    const seen = new Map<string, string>();
    const dups: string[] = [];
    for (const d of docs) {
      const prev = seen.get(String(d.id));
      if (prev) dups.push(`${d.id}: ${prev} i ${d.file}`);
      seen.set(String(d.id), d.file);
    }
    expect(dups).toEqual([]);
  });

  it('nazwy procesow sa unikalne', () => {
    const names = docs.map((d) => d.name);
    expect(new Set(names).size).toBe(names.length);
  });
});
