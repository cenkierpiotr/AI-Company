export type DecisionInput =
  | { kind: 'approve'; expandedSections?: number; reason?: string }
  | { kind: 'edit'; editedPayload?: Record<string, unknown>; expandedSections?: number; reason?: string }
  | { kind: 'reject'; reason?: string };

function extras(d: { expandedSections?: number | undefined; reason?: string | undefined }): Record<string, unknown> {
  const reason = d.reason?.trim();
  return {
    ...(d.expandedSections && d.expandedSections > 0 ? { expanded_sections: d.expandedSections } : {}),
    ...(reason ? { reason } : {}),
  };
}

// Ciało POST /api/v1/approvals/:id/decision zgodne ze ścisłym schematem core.
export function buildDecisionBody(d: DecisionInput): Record<string, unknown> {
  if (d.kind === 'approve') return { decision: 'approve', ...extras(d) };
  if (d.kind === 'edit') {
    if (!d.editedPayload) throw new Error('Decyzja edit wymaga edited_payload.');
    return { decision: 'edit', edited_payload: d.editedPayload, ...extras(d) };
  }
  const reason = d.reason?.trim();
  return { decision: 'reject', ...(reason ? { reason } : {}) };
}

export function formatDecisionTime(ms: number): string {
  const sec = Math.max(0, ms) / 1000;
  if (sec < 60) return `${sec.toFixed(1).replace('.', ',')} s`;
  const total = Math.round(sec);
  return `${Math.floor(total / 60)} min ${total % 60} s`;
}
