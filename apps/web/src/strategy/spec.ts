import type { ModuleSpec } from '../module-ui/model';

export const strategySpec: ModuleSpec = {
  slug: "strategy",
  title: "Strategia i OKR",
  description: "Cele, wyniki kluczowe i wskaźniki KPI.",
  sections: [
    { id: "kpis", title: "Status wskaźników KPI", empty: "Brak zdefiniowanych wskaźników KPI.", path: "/api/v1/strategy/kpis/status", key: "statuses" },
    { id: "progress", title: "Postęp celów", empty: "Brak aktywnych celów OKR.", path: "/api/v1/strategy/progress", key: "progress" },
  ],
};
