import { describe, expect, it } from 'vitest';
import { GOLDEN_RULES_CATALOG } from '../src/golden-rules-catalog.js';
import { DEPARTMENTS } from '../src/golden-rules.js';
import { buildGoldenMatrix, channelOfTrigger, MATRIX_CHANNELS, matrixChannels, renderGoldenMatrixMarkdown } from '../src/golden-matrix.js';

describe('macierz dział x kanał x reguła (T12)', () => {
  it('pokrywa wszystkie działy i kanały, a każda z 30 reguł trafia do dokładnie jednej komórki', () => {
    const cells = buildGoldenMatrix(GOLDEN_RULES_CATALOG);
    expect(cells.length).toBe(DEPARTMENTS.length * MATRIX_CHANNELS.length);
    const all = cells.flatMap((c) => c.rules);
    expect(all.length).toBe(30);
    expect(new Set(all).size).toBe(30);
  });
  it('mapuje wyzwalacze na kanały', () => {
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.email.draft_new' })).toBe('email');
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.payment.prepare' })).toBe('platnosci');
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.task.create' })).toBe('zadania');
    expect(channelOfTrigger({ kind: 'schedule', value: 'daily' })).toBe('harmonogram');
    expect(channelOfTrigger({ kind: 'event', value: 'sales.offer.created' })).toBe('zdarzenia');
  });
  it('render jest deterministyczny i bez em-dash', () => {
    const md = renderGoldenMatrixMarkdown(GOLDEN_RULES_CATALOG);
    expect(renderGoldenMatrixMarkdown(GOLDEN_RULES_CATALOG)).toBe(md);
    expect(md).not.toContain('—');
  });
});

describe('macierz z rejestru kanałów (źródło strukturalne)', () => {
  const source = {
    list: () => [
      { code: 'mail-main', kind: 'email' },
      { code: 'sms-sandbox', kind: 'sms' },
      { code: 'voice-sandbox', kind: 'voice' },
      { code: 'sms-2', kind: 'sms' },
    ],
  };
  it('dodaje odrębne rodzaje kanałów jako kolumny (bez email, posortowane, unikalne)', () => {
    expect(matrixChannels(source)).toEqual([...MATRIX_CHANNELS, 'sms', 'voice']);
    expect(matrixChannels()).toEqual([...MATRIX_CHANNELS]);
  });
  it('intencja o domenie równej rodzajowi z rejestru trafia do tej kolumny, inne bez zmian', () => {
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.sms.send' }, source)).toBe('sms');
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.sms.send' })).toBe('zadania');
    expect(channelOfTrigger({ kind: 'intent', value: 'intent.task.create' }, source)).toBe('zadania');
  });
  it('każda reguła nadal trafia do dokładnie jednej komórki, a render zawiera nowe kolumny', () => {
    const cells = buildGoldenMatrix(GOLDEN_RULES_CATALOG, source);
    expect(cells.length).toBe(DEPARTMENTS.length * (MATRIX_CHANNELS.length + 2));
    const all = cells.flatMap((c) => c.rules);
    expect(new Set(all).size).toBe(30);
    expect(all.length).toBe(30);
    expect(renderGoldenMatrixMarkdown(GOLDEN_RULES_CATALOG, source)).toContain('| sms | voice |');
  });
});
