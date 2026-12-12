/** Magistrala zdarzen gry: decyzja daje XP, pasek poziomu odswieza sie bez przeladowania. */
export const XP_EVENT = 'acos:xp';
export const XP_PER_DECISION = 10;

export interface XpEventDetail { delta: number; reason: 'decision' | 'badge' | 'level' | 'sync' }

export function emitXp(delta: number = XP_PER_DECISION, reason: XpEventDetail['reason'] = 'decision'): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent<XpEventDetail>(XP_EVENT, { detail: { delta, reason } }));
}
