import type { InboxZone, TaintLevel } from '@acos/contracts';

// Reguła deterministyczna (bez LLM): płatności i finanse są krytyczne; wymóg podglądu treści albo
// taint=untrusted (dane z niezaufanego źródła) wymagają uwagi człowieka, reszta jest rutynowa.
// Pozycja untrusted nigdy nie trafia do strefy rutynowej.
const CRITICAL_TYPE = /^intent\.(payment|finance)\./;

export function assignZone(input: { type: string; requiresContentPreview: boolean; taint?: TaintLevel }): InboxZone {
  if (CRITICAL_TYPE.test(input.type)) return 'critical';
  if (input.requiresContentPreview || input.taint === 'untrusted') return 'attention';
  return 'routine';
}
