import type { ContractTemplate } from './types.js';

// Wzorce umów firmy Lumera (dane syntetyczne, bez cen i walut). Zmiana wzorca = przegląd prawnika.
export const LEGAL_TEMPLATES: readonly ContractTemplate[] = [
  {
    id: 'umowa-uslugi',
    title: 'Umowa o świadczenie usług',
    body: 'Umowa o świadczenie usług zawarta pomiędzy {{zamawiajacy}} a {{wykonawca}} w dniu {{data}}.',
    clauses: [
      { id: 'poufnosc', title: 'Poufność', text: 'Strony zobowiązują się do zachowania w poufności informacji uzyskanych w związku z umową.' },
      { id: 'rodo', title: 'Ochrona danych osobowych', text: 'Strony przetwarzają dane osobowe zgodnie z rozporządzeniem RODO i zawartą umową powierzenia.' },
      { id: 'rozwiazanie', title: 'Rozwiązanie umowy', text: 'Każda ze stron może wypowiedzieć umowę z zachowaniem miesięcznego okresu wypowiedzenia.' },
    ],
  },
  {
    id: 'nda',
    title: 'Umowa o zachowaniu poufności',
    body: 'Umowa o zachowaniu poufności zawarta pomiędzy {{strona_a}} a {{strona_b}} w dniu {{data}}.',
    clauses: [
      { id: 'definicja', title: 'Informacje poufne', text: 'Informacjami poufnymi są wszelkie informacje przekazane przez stronę ujawniającą w jakiejkolwiek formie.' },
      { id: 'okres', title: 'Okres obowiązywania', text: 'Obowiązek poufności trwa przez okres trzech lat od dnia zakończenia współpracy.' },
    ],
  },
];

export const findTemplate = (id: string): ContractTemplate | undefined => LEGAL_TEMPLATES.find((t) => t.id === id);
