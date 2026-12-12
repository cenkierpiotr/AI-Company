import type { ModuleSpec } from '../module-ui/model';

export const investorRelationsSpec: ModuleSpec = {
  slug: "investor-relations",
  title: "Relacje inwestorskie",
  description: "Komunikaty i kalendarz raportowania.",
  sections: [
    { id: "announcements", title: "Komunikaty", empty: "Brak komunikatów. Komunikat jest szkicem do czasu zatwierdzenia człowieka.", path: "/api/v1/ir/announcements", key: "announcements" },
    { id: "calendar", title: "Kalendarz (najbliższe 90 dni)", empty: "Brak wpisów w kalendarzu.", path: "/api/v1/ir/calendar/upcoming?days=90", key: "entries" },
  ],
};
