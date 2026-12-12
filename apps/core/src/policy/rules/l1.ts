import type { TaintLevel } from '@acos/contracts';

export interface L1Input {
  type: string;
  taint: TaintLevel;
}

// Wynik reguł L1 jest wyłącznie szkicem: typ nie dopuszcza trybu execute.
export interface L1Result {
  mode: 'draft';
  requiresContentPreview: boolean;
  rule: string;
}

export function applyL1(input: L1Input): L1Result {
  if (input.taint === 'untrusted') {
    return { mode: 'draft', requiresContentPreview: true, rule: 'l1.draft_untrusted_preview' };
  }
  return { mode: 'draft', requiresContentPreview: false, rule: 'l1.draft' };
}
