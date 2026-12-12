import type { ModuleSpec } from '../module-ui/model';

export const groupSpec: ModuleSpec = {
  slug: "group",
  title: "Grupa kapitałowa",
  description: "Struktura spółek i rozliczenia wewnątrzgrupowe.",
  sections: [
    { id: "tree", title: "Struktura grupy", empty: "Brak spółek w grupie.", path: "/api/v1/group/tree", key: "tree" },
    { id: "settlements", title: "Rozliczenia", empty: "Brak rozliczeń wewnątrzgrupowych.", path: "/api/v1/group/settlements", key: "settlements" },
  ],
};
