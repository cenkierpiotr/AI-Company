import type { ModuleSpec } from '../module-ui/model';

export const controlsSpec: ModuleSpec = {
  slug: "controls",
  title: "Kontrole wewnętrzne",
  description: "Lista kontroli, macierz pokrycia ryzyk i zaległe testy.",
  sections: [
    { id: "list", title: "Kontrole", empty: "Brak zdefiniowanych kontroli.", path: "/api/v1/controls/list", key: "controls" },
    { id: "matrix", title: "Macierz kontroli i ryzyk", empty: "Macierz jest pusta do czasu powiązania kontroli z ryzykami.", path: "/api/v1/controls/matrix", key: "rows" },
    { id: "uncovered", title: "Ryzyka bez kontroli", empty: "Wszystkie ryzyka mają kontrolę albo rejestr jest pusty.", path: "/api/v1/controls/uncovered", key: "risks" },
    { id: "overdue", title: "Zaległe testy kontroli", empty: "Brak zaległych testów.", path: "/api/v1/controls/overdue", key: "controls" },
  ],
};
