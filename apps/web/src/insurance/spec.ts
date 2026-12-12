import type { ModuleSpec } from '../module-ui/model';

export const insuranceSpec: ModuleSpec = {
  slug: "insurance",
  title: "Ubezpieczenia",
  description: "Polisy i terminy ich wygasania.",
  sections: [
    { id: "expiring", title: "Polisy wygasające w 60 dni", empty: "Brak polis bliskich wygaśnięcia.", path: "/api/v1/insurance/policies/expiring?days=60", key: "items" },
  ],
};
