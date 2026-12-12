import type { ModuleSpec } from '../module-ui/model';

export const bhpEsgSpec: ModuleSpec = {
  slug: "bhp-esg",
  title: "BHP i ESG",
  description: "Szkolenia BHP, wypadki i wskaźniki ESG.",
  sections: [
    { id: "trainings", title: "Szkolenia wygasające w 30 dni", empty: "Brak szkoleń BHP bliskich wygaśnięcia.", path: "/api/v1/bhp/trainings/expiring?withinDays=30", key: "items" },
    { id: "purgeable", title: "Wypadki do usunięcia po okresie retencji", empty: "Brak danych o wypadkach do usunięcia.", path: "/api/v1/bhp/accidents/purgeable", key: "items" },
  ],
};
