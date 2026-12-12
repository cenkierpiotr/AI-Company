import type { ModuleSpec } from '../module-ui/model';

export const ismsSpec: ModuleSpec = {
  slug: "isms",
  title: "ISMS: bezpieczeństwo informacji",
  description: "Rejestr aktywów, deklaracja stosowania (SoA) i plany ciągłości działania.",
  sections: [
    { id: "plans-due", title: "Plany do przetestowania", empty: "Brak planów wymagających testu. Plany ciągłości pojawią się po zarejestrowaniu w module ISMS.", path: "/api/v1/isms/plans/due", key: "items" },
  ],
};
