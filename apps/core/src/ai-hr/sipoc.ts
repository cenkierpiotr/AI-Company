import { createHash } from 'node:crypto';
import { z } from 'zod';
import { matchPersona } from './persona-match.js';
import type { Persona } from './persona-catalog.js';

// W8: wywiad SIPOC (dostawcy, wejscia, proces, wyjscia, klienci) -> szkic roli. Szkic to wylacznie propozycja (ADR-0014/0023).
const item = z.string().trim().min(2).max(200);
const list = z.array(item).min(1).max(10);

export const SipocInterviewSchema = z
  .object({
    roleName: z.string().trim().min(3).max(100),
    department: z.string().regex(/^[a-z]{2,24}$/).optional(),
    purpose: z.string().trim().min(5).max(400),
    suppliers: list,
    inputs: list,
    process: z.array(item).min(2).max(12),
    outputs: list,
    customers: list,
    ownerRef: z.string().trim().min(2).max(120),
  })
  .strict();
export type SipocInterview = z.infer<typeof SipocInterviewSchema>;

export interface JobCard {
  title: string;
  department: string;
  purpose: string;
  responsibilities: string[];
  inputs: string[];
  outputs: string[];
  interfaces: { suppliers: string[]; customers: string[] };
  kpis: string[];
  boundaries: string[];
}

export interface RaciRow {
  activity: string;
  responsible: string;
  accountable: string;
  consulted: string[];
  informed: string[];
}

export interface ManifestDraft {
  api_version: 'v1alpha1';
  name: string;
  role: string;
  max_autonomy: number;
  tools: string[];
  approval: { payment_threshold_minor: 0 };
  inbox_zones: { untrusted: 'attention'; routine: 'routine' };
}

export interface StyleDraft {
  roleCode: string;
  tone: Persona['tone'];
  traits: string[];
  phrases: string[];
  formality: number;
  avgSentenceWords: number;
}

export interface RoleDraftContent {
  jobCard: JobCard;
  raci: RaciRow[];
  persona: { id: string; name: string; score: number; alternatives: { id: string; name: string; score: number }[] };
  manifest: ManifestDraft;
  style: StyleDraft;
}

const FORMALITY: Record<Persona['tone'], number> = { formal: 0.9, neutral: 0.6, warm: 0.45, concise: 0.55, direct: 0.5 };

/** Kanoniczny odcisk wywiadu (idempotencja: ten sam wywiad = ten sam szkic). */
export const interviewFingerprint = (i: SipocInterview): string =>
  createHash('sha256').update(JSON.stringify([i.roleName, i.department ?? '', i.purpose, i.suppliers, i.inputs, i.process, i.outputs, i.customers, i.ownerRef])).digest('hex');

export type BuildResult = { ok: true; content: RoleDraftContent } | { ok: false; reason: 'NO_PERSONA' };

export function buildRoleDraft(i: SipocInterview, catalog: readonly Persona[]): BuildResult {
  const text = [i.roleName, i.purpose, ...i.process, ...i.outputs].join(' ');
  const m = matchPersona(catalog, { text, ...(i.department ? { department: i.department } : {}) });
  if (!m.best) return { ok: false, reason: 'NO_PERSONA' };
  const p = m.best.persona;
  const department = i.department ?? p.department;
  const roleCode = p.roleCode;
  const jobCard: JobCard = {
    title: i.roleName,
    department,
    purpose: i.purpose,
    responsibilities: i.process.map((s) => `Wykonuje krok: ${s}`),
    inputs: i.inputs,
    outputs: i.outputs,
    interfaces: { suppliers: i.suppliers, customers: i.customers },
    kpis: i.outputs.map((o) => `Terminowość i poprawność: ${o}`),
    boundaries: [
      `Poziom autonomii L${p.autonomyLevel}; działania ponad poziom wymagają zatwierdzenia człowieka`,
      'Brak dostępu do danych osobowych poza zakresem procesu',
      'Brak płatności bez zatwierdzenia (próg 0)',
    ],
  };
  const raci: RaciRow[] = i.process.map((s) => ({ activity: s, responsible: `agent:${roleCode}`, accountable: `human:${i.ownerRef}`, consulted: i.suppliers, informed: i.customers }));
  const manifest: ManifestDraft = {
    api_version: 'v1alpha1',
    name: `${department}-${roleCode}`.slice(0, 80),
    role: `${i.roleName}: ${i.purpose}`.slice(0, 300),
    max_autonomy: p.autonomyLevel,
    tools: [...p.tools],
    approval: { payment_threshold_minor: 0 },
    inbox_zones: { untrusted: 'attention', routine: 'routine' },
  };
  const style: StyleDraft = {
    roleCode,
    tone: p.tone,
    traits: p.competencies.slice(0, 5).map((c) => c.slice(0, 80)),
    phrases: [`Przekazuję wynik: ${i.outputs[0] ?? 'zadanie'}`.slice(0, 80), 'Wymaga Twojej decyzji'],
    formality: FORMALITY[p.tone],
    avgSentenceWords: 14,
  };
  return {
    ok: true,
    content: {
      jobCard,
      raci,
      persona: { id: p.id, name: p.name, score: m.best.score, alternatives: m.alternatives.map((a) => ({ id: a.persona.id, name: a.persona.name, score: a.score })) },
      manifest,
      style,
    },
  };
}
