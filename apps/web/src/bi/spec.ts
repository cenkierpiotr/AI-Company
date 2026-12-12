import type { ModuleSpec } from '../module-ui/model';

export const biSpec: ModuleSpec = {
  slug: "bi",
  title: "Business Intelligence",
  description: "Metryki i raporty zarządcze.",
  sections: [
    { id: "metrics", title: "Metryki", empty: "Brak zdefiniowanych metryk.", path: "/api/v1/bi/metrics", key: "metrics" },
    { id: "reports", title: "Raporty", empty: "Brak raportów. Raport jest szkicem do czasu zatwierdzenia człowieka.", path: "/api/v1/bi/reports", key: "reports" },
  ],
};
