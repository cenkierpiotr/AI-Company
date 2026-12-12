import type { ModuleSpec } from '../module-ui/model';

export const itsmSpec: ModuleSpec = {
  slug: "itsm",
  title: "ITSM: usługi IT",
  description: "Zgłoszenia i umowy poziomu usług (SLA).",
  sections: [
    { id: "sla-breaches", title: "Naruszenia SLA", empty: "Brak naruszeń SLA.", path: "/api/v1/itsm/sla/breaches", key: "items" },
  ],
};
