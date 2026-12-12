import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { z } from 'zod';
import { CORE_DEPARTMENTS, DEPARTMENT_CODES, PROFILE_IDS } from '../profiles/types.js';
import { PROCESS_DEPARTMENT } from '../profiles/catalog.js';
import { COMPLIANCE_CODES, INDUSTRY_IDS, RECOMMENDABLE_FLAGS, type IndustryId, type IndustryPack } from './types.js';

// Schemat pakietu branzowego (strict: nieznany klucz odrzuca walidacja, fail closed) plus spojnosc miedzy polami.

const Department = z.enum(DEPARTMENT_CODES as unknown as [string, ...string[]]);
const Flags = z.strictObject(Object.fromEntries(RECOMMENDABLE_FLAGS.map((f) => [f, z.boolean().optional()])));

export const IndustryPackFile = z
  .strictObject({
    id: z.enum(INDUSTRY_IDS as unknown as [string, ...string[]]),
    label: z.string().min(2).max(80),
    description: z.string().min(5).max(300),
    min_profile: z.enum(PROFILE_IDS as unknown as [string, ...string[]]),
    departments: z.array(Department).min(1),
    processes: z.array(z.string()),
    agent_roles: z.array(z.string().regex(/^ai-[a-z0-9]+$/)),
    compliance: z.array(z.enum(COMPLIANCE_CODES)).min(1),
    flags: Flags,
  })
  .superRefine((p, ctx) => {
    const dup = (xs: readonly string[], what: string): void => {
      if (new Set(xs).size !== xs.length) ctx.addIssue({ code: 'custom', message: `${what}: duplikaty` });
    };
    dup(p.departments, 'departments');
    dup(p.processes, 'processes');
    dup(p.agent_roles, 'agent_roles');
    dup(p.compliance, 'compliance');
    for (const c of CORE_DEPARTMENTS) {
      if (!p.departments.includes(c)) ctx.addIssue({ code: 'custom', message: `brak dzialu rdzeniowego: ${c}` });
    }
    for (const proc of p.processes) {
      const dept = PROCESS_DEPARTMENT[proc];
      if (!dept) ctx.addIssue({ code: 'custom', message: `nieznany proces: ${proc}` });
      else if (!p.departments.includes(dept)) ctx.addIssue({ code: 'custom', message: `proces ${proc} wymaga dzialu ${dept}` });
    }
    for (const role of p.agent_roles) {
      if (!p.departments.includes(role.slice(3))) ctx.addIssue({ code: 'custom', message: `rola ${role} bez wlaczonego dzialu` });
    }
    for (const c of ['rodo', 'ai_act'] as const) {
      if (!p.compliance.includes(c)) ctx.addIssue({ code: 'custom', message: `compliance musi zawierac ${c}` });
    }
  });

export function parsePack(text: string, source: string): IndustryPack {
  const r = IndustryPackFile.safeParse(parse(text));
  if (!r.success) throw new Error(`Pakiet branzowy ${source} niepoprawny: ${r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
  const p = r.data;
  return {
    id: p.id as IndustryId,
    label: p.label,
    description: p.description,
    minProfile: p.min_profile as IndustryPack['minProfile'],
    departments: p.departments as IndustryPack['departments'],
    processes: p.processes,
    agentRoles: p.agent_roles,
    compliance: p.compliance,
    flags: p.flags as IndustryPack['flags'],
  };
}

/** Katalog z pakietami: repo/industry (ta sama glebokosc z src/ i dist/). */
export const DEFAULT_INDUSTRY_DIR = new URL('../../../../industry/', import.meta.url);

export function loadPacks(dir: URL | string = DEFAULT_INDUSTRY_DIR): Record<IndustryId, IndustryPack> {
  const base = typeof dir === 'string' ? dir : dir.pathname;
  const out: Partial<Record<IndustryId, IndustryPack>> = {};
  for (const id of INDUSTRY_IDS) {
    const file = join(base, `${id}.yaml`);
    const pack = parsePack(readFileSync(file, 'utf8'), `${id}.yaml`);
    if (pack.id !== id) throw new Error(`Pakiet ${id}.yaml ma id ${pack.id}`);
    out[id] = pack;
  }
  return out as Record<IndustryId, IndustryPack>;
}
