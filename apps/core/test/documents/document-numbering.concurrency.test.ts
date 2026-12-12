import { describe, expect, it } from 'vitest';
import {
  InMemoryNumberAllocator, PgNumberAllocator, formatDocumentNumber, parseDocumentNumber,
} from '../../src/documents/numbering.js';

describe('numeracja dokumentow', () => {
  it('format i parsowanie <typ>/<rok>/<numer>', () => {
    expect(formatDocumentNumber('POL', 2026, 7)).toBe('POL/2026/7');
    expect(parseDocumentNumber('POL/2026/7')).toEqual({ docType: 'POL', year: 2026, seq: 7 });
    expect(parseDocumentNumber('pol/2026/7')).toBeNull();
    expect(() => formatDocumentNumber('bad type', 2026, 1)).toThrow();
    expect(() => formatDocumentNumber('POL', 1999, 1)).toThrow();
  });

  it('50 wspolbieznych zadan daje 50 unikalnych, ciaglych numerow (in-memory)', async () => {
    const a = new InMemoryNumberAllocator();
    const nums = await Promise.all(Array.from({ length: 50 }, () => a.next('POL', 2026)));
    expect(new Set(nums).size).toBe(50);
    expect(nums.map((n) => parseDocumentNumber(n)!.seq).sort((x, y) => x - y)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
  });

  it('licznik jest osobny per typ i rok', async () => {
    const a = new InMemoryNumberAllocator();
    expect(await a.next('POL', 2026)).toBe('POL/2026/1');
    expect(await a.next('POL', 2027)).toBe('POL/2027/1');
    expect(await a.next('UMW', 2026)).toBe('UMW/2026/1');
  });

  it('implementacja Pg uzywa jednego atomowego upsertu i 50 rownoleglych wywolan daje unikalne numery', async () => {
    const counters = new Map<string, number>();
    const queries: string[] = [];
    const pool = {
      async query(text: string, params?: unknown[]) {
        queries.push(text);
        const key = `${String(params?.[0])}|${String(params?.[1])}`;
        const v = (counters.get(key) ?? 0) + 1; // symuluje blokade wiersza przez ON CONFLICT DO UPDATE
        counters.set(key, v);
        return { rows: [{ last_number: String(v) }] };
      },
    };
    const a = new PgNumberAllocator(pool);
    const nums = await Promise.all(Array.from({ length: 50 }, () => a.next('FAK', 2026)));
    expect(new Set(nums).size).toBe(50);
    expect(queries.every((q) => /ON CONFLICT \(doc_type, year\) DO UPDATE SET last_number = document_number_counters\.last_number \+ 1/.test(q))).toBe(true);
    await expect(a.next('zly typ', 2026)).rejects.toThrow();
  });
});
