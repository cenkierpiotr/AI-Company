import type { ControlFrequency, ControlKind } from './types.js';

/** Dane syntetyczne firmy Lumera (bez danych osobowych): katalog kontroli do demo i testow. */
export const LUMERA_CONTROLS: ReadonlyArray<{ key: string; title: string; objective: string; kind: ControlKind; frequency: ControlFrequency }> = [
  { key: 'c1', title: 'Nadzór nad dostępem do systemów', objective: 'Zapewnić, że uprawnienia w systemach są przyznawane zgodnie z rolą i regularnie weryfikowane.', kind: 'preventive', frequency: 'quarterly' },
  { key: 'c2', title: 'Zasada czterech oczu przy płatnościach', objective: 'Zapewnić, że każda płatność jest zatwierdzana przez drugą uprawnioną osobę przed realizacją.', kind: 'preventive', frequency: 'monthly' },
  { key: 'c3', title: 'Testy odtwarzania kopii zapasowych', objective: 'Potwierdzić, że kopie zapasowe danych krytycznych są kompletne i możliwe do odtworzenia.', kind: 'detective', frequency: 'quarterly' },
  { key: 'c4', title: 'Przegląd retencji danych RODO', objective: 'Zapewnić, że dane są przechowywane tylko przez okres zgodny z polityką retencji i przepisami.', kind: 'detective', frequency: 'annual' },
  { key: 'c5', title: 'Weryfikacja dostawców przed onboardingiem', objective: 'Zapewnić, że dostawcy przed współpracą przechodzą ocenę ryzyka i wymagane kontrole.', kind: 'preventive', frequency: 'quarterly' },
  { key: 'c6', title: 'Kontrola zamknięcia miesiąca', objective: 'Zapewnić kompletność i poprawność rozliczeń oraz uzgodnień przed zamknięciem okresu.', kind: 'detective', frequency: 'monthly' },
];
