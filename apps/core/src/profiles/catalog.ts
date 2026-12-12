import { DEPARTMENT_LABELS, PROFILE_IDS, type DepartmentCode, type PositionTemplate, type ProfileDefinition, type ProfileId, type RaciTemplate } from './types.js';

// W48 Task 1-2: katalog profili jako DANE. Profil = zestaw dzialow + pakiet stanowisk + macierz RACI per proces.
// Zasady wspolne: wlasciciel (owner) zawsze czlowiekiem; A zawsze czlowiek (agent nigdy nie jest A); dokladnie jedno A i co najmniej jedno R na proces.

/** Proces (processes/*.yaml) i dzial, do ktorego nalezy. */
export const PROCESS_DEPARTMENT: Readonly<Record<string, DepartmentCode>> = {
  p2p: 'p2p',
  'sales-lead': 'sales',
  'support-ticket': 'support',
  'marketing-campaign': 'marketing',
  'hr-recruitment': 'hr',
  collections: 'collections',
  'logistics-fulfilment': 'logistics',
  'legal-contract': 'legal',
  'authority-filing': 'authorities',
};

export const OWNER_POSITION = 'owner';
export const agentPositionCode = (d: DepartmentCode): string => `ai-${d}`;
export const headPositionCode = (d: DepartmentCode): string => `head-${d}`;

interface Spec {
  id: ProfileId;
  label: string;
  headcount: { min: number; max: number | null };
  departments: readonly DepartmentCode[];
  /** Dzialy z osobnym kierownikiem (czlowiekiem); pozostale podlegaja wlascicielowi. */
  heads: readonly DepartmentCode[];
}

function build(s: Spec): ProfileDefinition {
  const positions: PositionTemplate[] = [{ code: OWNER_POSITION, title: 'Właściciel / zarząd', kind: 'human', department: 'finance' }];
  for (const d of s.departments) {
    if (s.heads.includes(d)) positions.push({ code: headPositionCode(d), title: `Kierownik: ${DEPARTMENT_LABELS[d]}`, kind: 'human', department: d });
    positions.push({ code: agentPositionCode(d), title: `Agent AI: ${DEPARTMENT_LABELS[d]}`, kind: 'agent', department: d });
  }
  const raci: RaciTemplate[] = [];
  for (const [process, dept] of Object.entries(PROCESS_DEPARTMENT)) {
    if (!s.departments.includes(dept)) continue;
    const a = s.heads.includes(dept) ? headPositionCode(dept) : OWNER_POSITION;
    raci.push({ process, positionCode: agentPositionCode(dept), role: 'R' });
    raci.push({ process, positionCode: a, role: 'A' });
    if (a !== OWNER_POSITION) raci.push({ process, positionCode: OWNER_POSITION, role: 'I' });
    if (dept !== 'compliance' && s.departments.includes('compliance')) raci.push({ process, positionCode: agentPositionCode('compliance'), role: 'C' });
  }
  return { id: s.id, label: s.label, headcount: s.headcount, departments: s.departments, positions, raci };
}

const MICRO: readonly DepartmentCode[] = ['finance', 'p2p', 'compliance', 'audit', 'sales', 'support'];
const SMALL: readonly DepartmentCode[] = [...MICRO, 'marketing', 'collections', 'it', 'authorities'];
const MEDIUM: readonly DepartmentCode[] = [...SMALL, 'hr', 'logistics'];
const LARGE: readonly DepartmentCode[] = [...MEDIUM, 'legal'];

export const PROFILES: Readonly<Record<ProfileId, ProfileDefinition>> = {
  micro: build({ id: 'micro', label: 'Firma mikro', headcount: { min: 1, max: 9 }, departments: MICRO, heads: [] }),
  small: build({ id: 'small', label: 'Firma mała', headcount: { min: 10, max: 49 }, departments: SMALL, heads: ['sales', 'finance'] }),
  medium: build({ id: 'medium', label: 'Firma średnia', headcount: { min: 50, max: 249 }, departments: MEDIUM, heads: ['sales', 'finance', 'p2p', 'support', 'hr', 'logistics'] }),
  large: build({ id: 'large', label: 'Firma duża', headcount: { min: 250, max: null }, departments: LARGE, heads: LARGE.filter((d) => d !== 'audit') }),
};

export function getProfile(id: string): ProfileDefinition | undefined {
  return (PROFILE_IDS as readonly string[]).includes(id) ? PROFILES[id as ProfileId] : undefined;
}
