import type { ModuleSpec } from '../module-ui/model';

export const internalAuditSpec: ModuleSpec = {
  slug: "internal-audit",
  title: "Audyt wewnętrzny",
  description: "Plan audytów, ustalenia i działania naprawcze.",
  sections: [
    { id: "plan", title: "Plan audytów", empty: "Brak zaplanowanych audytów.", path: "/api/v1/internal-audit/plan", key: "audits" },
    { id: "findings", title: "Otwarte ustalenia", empty: "Brak otwartych ustaleń.", path: "/api/v1/internal-audit/open-findings", key: "findings" },
    { id: "actions", title: "Przeterminowane działania", empty: "Brak przeterminowanych działań.", path: "/api/v1/internal-audit/overdue-actions", key: "actions" },
  ],
};
