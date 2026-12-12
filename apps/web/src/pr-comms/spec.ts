import type { ModuleSpec } from '../module-ui/model';

export const prCommsSpec: ModuleSpec = {
  slug: "pr-comms",
  title: "PR i komunikacja",
  description: "Oświadczenia, wzmianki i sygnał kryzysowy.",
  sections: [
    { id: "statements", title: "Oświadczenia", empty: "Brak oświadczeń. Oświadczenie jest szkicem do czasu zatwierdzenia człowieka.", path: "/api/v1/pr/statements", key: "statements" },
  ],
};
