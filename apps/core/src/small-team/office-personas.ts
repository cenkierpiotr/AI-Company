import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { PersonaSchema, type Persona } from '../ai-hr/persona-catalog.js';
import { OFFICE_ROLE_CODES, OFFICE_ROLES } from './catalog.js';

// Persony biura (dzial "biuro") w osobnym pliku: nie zmieniaja kanonicznego katalogu 418 person (PERSONA_COUNT).
export const DEFAULT_OFFICE_PERSONAS_FILE = new URL('../../../../config/personas/personas-biuro.json', import.meta.url);

export function loadOfficePersonas(file: URL | string = DEFAULT_OFFICE_PERSONAS_FILE): Persona[] {
  const list = z.array(PersonaSchema).min(1).parse(JSON.parse(readFileSync(file, 'utf8')));
  const codes = new Set(list.map((p) => p.roleCode));
  for (const r of OFFICE_ROLE_CODES) {
    if (!codes.has(OFFICE_ROLES[r].personaRoleCode)) throw new Error(`Brak persony ${OFFICE_ROLES[r].personaRoleCode} dla roli ${r}`);
  }
  for (const p of list) if (p.department !== 'biuro') throw new Error(`Persona ${p.id} spoza działu biuro`);
  return list;
}
