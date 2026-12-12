import { createHash } from 'node:crypto';
import type { CustomRoleProject, CustomRoleRequest } from './custom-role.js';
import type { RaciRow, RoleDraftContent, SipocInterview, StyleDraft } from './sipoc.js';

// ADR-0026: zatwierdzony projekt roli trafia do ISTNIEJACEGO zatrudnienia (AiHrService) jako szkic roli z prosba w inboxie.
// To NIE jest zatrudnienie: agent powstaje dopiero po decyzji czlowieka w inboxie (hr_hiring = require_approval, ADR-0025).

export const customRoleFingerprint = (customDraftId: string): string => createHash('sha256').update(`custom-role-hire:${customDraftId}`).digest('hex');

const FORMALITY = { formal: 0.9, neutral: 0.6, warm: 0.45, concise: 0.55, direct: 0.5 } as const;

/** Wywiad SIPOC syntetyzowany z zadania czlowieka (do zapisu przy szkicu; spelnia schemat SipocInterview). */
export function interviewFromProject(req: CustomRoleRequest, p: CustomRoleProject): SipocInterview {
  const steps = req.duties.length >= 2 ? req.duties.slice(0, 12) : [...req.duties, 'Przekazanie wyniku do akceptacji człowieka'];
  return {
    roleName: p.title,
    ...(p.department ? { department: p.department } : {}),
    purpose: p.description.slice(0, 400),
    suppliers: [p.supervisorSuggestion],
    inputs: p.scope.in.slice(0, 10),
    process: steps,
    outputs: p.metrics.slice(0, 10).map((m) => m.slice(0, 200)),
    customers: [p.supervisorSuggestion],
    ownerRef: req.ownerRef,
  };
}

/** Tresc szkicu roli z projektu: autonomia L1, narzedzia z projektu, granice z zakresu "poza". */
export function contentFromProject(req: CustomRoleRequest, p: CustomRoleProject): RoleDraftContent {
  const department = p.department ?? 'general';
  const raci: RaciRow[] = p.duties.map((d) => ({ activity: d, responsible: `agent:${p.roleCode}`, accountable: `human:${req.ownerRef}`, consulted: [], informed: [p.supervisorSuggestion] }));
  const style: StyleDraft = {
    roleCode: p.roleCode,
    tone: p.tone,
    traits: p.duties.slice(0, 5).map((d) => d.slice(0, 80)),
    phrases: ['Wymaga Twojej decyzji', `Przekazuję wynik: ${p.title}`.slice(0, 80)],
    formality: FORMALITY[p.tone],
    avgSentenceWords: 14,
  };
  return {
    jobCard: {
      title: p.title,
      department,
      purpose: p.description,
      responsibilities: p.duties,
      inputs: p.scope.in,
      outputs: p.metrics,
      interfaces: { suppliers: [p.supervisorSuggestion], customers: [p.supervisorSuggestion] },
      kpis: p.metrics,
      boundaries: ['Poziom autonomii L1; działania ponad poziom wymagają zatwierdzenia człowieka', ...p.scope.out],
    },
    raci,
    persona: { id: `custom-${p.roleCode}`.slice(0, 60), name: p.title, score: 1, alternatives: [] },
    manifest: {
      api_version: 'v1alpha1',
      name: `${department}-${p.roleCode}`.slice(0, 80),
      role: `${p.title}: ${p.description}`.slice(0, 300),
      max_autonomy: 1,
      tools: [...p.permissions.tools],
      approval: { payment_threshold_minor: 0 },
      inbox_zones: { untrusted: 'attention', routine: 'routine' },
    },
    style,
  };
}
