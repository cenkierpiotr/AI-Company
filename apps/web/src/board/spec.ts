import type { ModuleSpec } from '../module-ui/model';

export const boardSpec: ModuleSpec = {
  slug: "board",
  title: "Zarząd i rada",
  description: "Członkowie, uchwały, głosowania i posiedzenia.",
  sections: [
    { id: "resolutions", title: "Rejestr uchwał", empty: "Brak uchwał. Uchwała powstaje jako szkic i wymaga głosowania oraz podpisu człowieka.", path: "/api/v1/board/resolutions", key: "resolutions" },
  ],
};
