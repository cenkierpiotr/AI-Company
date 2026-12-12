import type { ModuleSpec } from '../module-ui/model';

export const policiesSpec: ModuleSpec = {
  slug: "policies",
  title: "Polityki firmowe",
  description: "Wersje polityk i potwierdzenia zapoznania się.",
  sections: [
    { id: "pending", title: "Oczekujące potwierdzenia", empty: "Brak oczekujących potwierdzeń. Opublikuj wersję polityki, aby zebrać potwierdzenia.", path: "/api/v1/policies/versions/pending" },
  ],
};
