import type { ModuleSpec } from '../module-ui/model';

export const qmsSpec: ModuleSpec = {
  slug: "qms",
  title: "QMS: zarządzanie jakością",
  description: "Niezgodności i działania korygujące (CAPA).",
  sections: [
    { id: "capa-overdue", title: "Przeterminowane CAPA", empty: "Brak przeterminowanych działań korygujących.", path: "/api/v1/qms/capa/overdue", key: "items" },
  ],
};
