import type { ModuleSpec } from '../module-ui/model';

export const riskSpec: ModuleSpec = {
  slug: "risk",
  title: "Rejestr ryzyka",
  description: "Ryzyka, apetyt na ryzyko i luki DPIA.",
  sections: [
    { id: "heatmap", title: "Mapa ciepła", empty: "Brak ocenionych ryzyk. Zarejestruj i oceń ryzyko, aby zobaczyć mapę.", path: "/api/v1/risk/heatmap", key: "cells" },
    { id: "breaches", title: "Przekroczenia apetytu", empty: "Brak ryzyk przekraczających apetyt.", path: "/api/v1/risk/breaches", key: "risks" },
    { id: "dpia", title: "Luki DPIA", empty: "Brak ryzyk wymagających DPIA bez oceny.", path: "/api/v1/risk/dpia-gaps", key: "risks" },
  ],
};
