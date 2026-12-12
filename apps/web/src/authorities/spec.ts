import type { ModuleSpec } from '../module-ui/model';

export const authoritiesSpec: ModuleSpec = {
  slug: "authorities",
  title: "Urzędy i terminy",
  description: "Wnioski do urzędów i terminy ustawowe.",
  sections: [
    { id: "deadlines", title: "Terminy w ciągu 90 dni", empty: "Brak terminów urzędowych w tym oknie.", path: "/api/v1/authorities/deadlines/due", key: "deadlines", method: 'POST', body: {"withinDays":90} },
  ],
};
