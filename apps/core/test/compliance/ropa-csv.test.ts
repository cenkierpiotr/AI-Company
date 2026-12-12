import { describe, expect, it } from 'vitest';
import { ropaToCsv } from '../../src/compliance/ropa-csv.js';
import type { RopaEntryRow } from '../../src/compliance/repos.js';

// M1-T13: eksport ROPA do CSV (art. 30 RODO). Kolumny wg rejestru, bez treści osobowych.
const rows: RopaEntryRow[] = [
  {
    id: '11111111-1111-4111-8111-111111111111',
    systemId: '22222222-2222-4222-8222-222222222222',
    purpose: 'Szkice odpowiedzi na korespondencje',
    categories: ['dane identyfikacyjne', 'dane kontaktowe'],
    legalBasis: 'art. 6 ust. 1 lit. b i f',
    retention: 'do wygaśnięcia celu, potem crypto-shredding',
    processors: ['Dostawca modelu językowego (DPA podpisana)'],
    updatedAt: new Date('2026-12-14T10:00:00Z'),
  },
  {
    id: '33333333-3333-4333-8333-333333333333',
    systemId: '44444444-4444-4444-8444-444444444444',
    purpose: 'Dziennik audytu; wyłącznie metadane',
    categories: ['metadane bez danych osobowych'],
    legalBasis: 'art. 6 ust. 1 lit. f',
    retention: 'do ustalenia okresu przedawnienia',
    processors: [],
    updatedAt: new Date('2026-12-14T11:30:00Z'),
  },
];

describe('ropaToCsv', () => {
  it('zaczyna się od nagłówka z polami rejestru ROPA', () => {
    const csv = ropaToCsv([]);
    expect(csv.split('\n')[0]).toBe(
      'id;system_id;cel_przetwarzania;kategorie_danych;podstawa_prawna;retencja;procesorzy;aktualizacja',
    );
  });

  it('formatuje wiersze ze średnikami i escapuje znaki specjalne', () => {
    const csv = ropaToCsv(rows);
    const line1 = csv.split('\n')[1] ?? '';
    expect(line1).toContain('Szkice odpowiedzi na korespondencje');
    expect(line1).toContain('dane identyfikacyjne, dane kontaktowe');
    expect(line1).toContain('art. 6 ust. 1 lit. b i f');
    expect(line1).toContain('Dostawca modelu językowego (DPA podpisana)');
    expect(line1).toContain('2026-12-14T10:00:00.000Z');
    const line2 = csv.split('\n')[2] ?? '';
    // pusta lista procesorów daje puste pole (sąsiednie średniki), nie null ani undefined
    expect(line2).toContain(';;');
    expect(line2).not.toContain('null');
    expect(line2).not.toContain('undefined');
  });

  it('escapuje wartości ze średnikiem, cudzysłowem i nową linią (RFC 4180)', () => {
    const tricky: RopaEntryRow[] = [
      {
        ...rows[0]!,
        purpose: 'cel; ze "średnikiem" i\nnową linią',
      },
    ];
    const csv = ropaToCsv(tricky);
    expect(csv).toContain('"cel; ze ""średnikiem"" i');
    expect(csv).toContain('nową linią"');
    // jedna linia logiczna: newline istnieje tylko wewnątrz cudzysłowu, liczba fizycznych linii rośnie o 1
    expect(csv.split('\n').length).toBe(4); // nagłówek + wartość z \n + domknięcie + koniec
  });

  it('nie zawiera znaku tabulatora ani wartości null/undefined z pustych pól', () => {
    const csv = ropaToCsv(rows);
    expect(csv).not.toContain('\t');
    expect(csv).not.toContain('null');
    expect(csv).not.toContain('undefined');
  });
});
