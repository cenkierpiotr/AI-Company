import { createElement } from 'react';
import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { CognitiveStepper } from '../src/stepper/CognitiveStepper.js';
import { stepPhase, PHASES, type StepItem } from '../src/stepper/phase.js';

// Test bez DOM: logika faz czysta + render HTML z deterministycznym stanem (useEffect nie działa w SSR,
// więc komponent przyjmuje wstrzyknięte kroki przez propsy; strumień SSE testuje e2e).

const STEP = (over: Partial<StepItem> = {}): StepItem => ({
  seq: 1,
  kind: 'tool_call',
  label: 'Odczyt danych',
  ...(over as object),
}) as StepItem;

describe('stepPhase: mapowanie kroków na fazy poznawcze', () => {
  it('pierwszy tool_call = odczyt, kolejne = analiza, final = szkic, potem oczekiwanie na człowieka', () => {
    expect(stepPhase([STEP({ seq: 1, kind: 'tool_call' })])).toBe('odczyt');
    expect(
      stepPhase([
        STEP({ seq: 1, kind: 'tool_call', label: 'Odczyt 1' }),
        STEP({ seq: 2, kind: 'tool_call', label: 'Analiza 1' }),
      ]),
    ).toBe('analiza');
    expect(
      stepPhase([
        STEP({ seq: 1, kind: 'tool_call', label: 'Odczyt 1' }),
        STEP({ seq: 2, kind: 'final', label: 'Szkic gotowy' }),
      ]),
    ).toBe('oczekiwanie na człowieka');
  });

  it('error = błąd (ostatni krok wygrywa)', () => {
    expect(stepPhase([STEP({ seq: 1, kind: 'tool_call' }), STEP({ seq: 2, kind: 'error', label: 'Nie udało się' })])).toBe('błąd');
  });

  it('brak kroków = odczyt (faza początkowa)', () => {
    expect(stepPhase([])).toBe('odczyt');
  });

  it('fazy to dokładnie cztery etykiety po polsku', () => {
    expect(PHASES).toEqual(['odczyt', 'analiza', 'szkic', 'oczekiwanie na człowieka']);
  });
});

describe('CognitiveStepper (render)', () => {
  const render = (steps: StepItem[], phase: string = stepPhase(steps)) =>
    renderToString(createElement(CognitiveStepper, { taskId: '22222222-2222-4222-8222-222222222222', steps, phase }));

  it('pokazuje wszystkie fazy, bieżącą wyróżnioną', () => {
    const html = render([]);
    for (const p of PHASES) expect(html).toContain(p);
    expect(html).toMatch(/aria-current="step"|class="[^"]*phase-current/);
  });

  it('wypisuje etykiety kroków z numerami', () => {
    const html = render([STEP({ seq: 1, label: 'Odczyt statusu' }), STEP({ seq: 2, kind: 'final', label: 'Szkic odpowiedzi' })]);
    expect(html).toContain('Odczyt statusu');
    expect(html).toContain('Szkic odpowiedzi');
  });

  it('komunikat dostępności (aria-live) dla nowych kroków', () => {
    const html = render([STEP({ seq: 1, label: 'Krok 1' })]);
    expect(html).toMatch(/aria-live="(polite|assertive)"/);
  });

  it('bez inline style i adresów zewnętrznych', () => {
    const html = render([STEP()]);
    expect(html).not.toContain('style=');
    expect(html).not.toMatch(/https?:\/\//);
  });
});
