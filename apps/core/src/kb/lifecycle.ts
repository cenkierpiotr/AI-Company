import { createError, type ActionableError } from '@acos/contracts';

// M5-T04: cykl zycia artykulu KCS v6. Publikacja tylko po recenzji czlowieka innego niz autor.
export type KbState = 'draft' | 'in_review' | 'published' | 'retired';
export type Trust = 'trusted' | 'untrusted';

export interface KbArticle {
  id: string;
  slug: string;
  title: string;
  body: string;
  state: KbState;
  trust: Trust;
  authorPersonId: string;
  reviewedByPersonId: string | null;
  publishedAt: Date | null;
}

export interface KbPerson {
  id: string;
  kind: 'human' | 'agent';
  isActive: boolean;
}

export type KbResult = { ok: true; article: KbArticle } | { ok: false; error: ActionableError };

function fail(code: 'FORBIDDEN' | 'CONFLICT', message: string, cid: string): KbResult {
  return { ok: false, error: createError({ code, message, correlation_id: cid }) };
}

/** Tresc napisana przez agenta jest untrusted; czlowiek tworzy trusted dopiero po recenzji. */
export function initialTrust(author: KbPerson): Trust {
  void author;
  return 'untrusted';
}

export function submitForReview(a: KbArticle, cid: string): KbResult {
  if (a.state !== 'draft') return fail('CONFLICT', `Artykul w stanie ${a.state} nie moze isc do recenzji`, cid);
  return { ok: true, article: { ...a, state: 'in_review' } };
}

export function publish(a: KbArticle, reviewer: KbPerson, now: Date, cid: string): KbResult {
  if (a.state !== 'in_review') return fail('CONFLICT', `Publikacja wymaga stanu in_review, jest ${a.state}`, cid);
  if (reviewer.kind !== 'human' || !reviewer.isActive) {
    return fail('FORBIDDEN', 'Publikowac moze wylacznie aktywny czlowiek (agent nie recenzuje)', cid);
  }
  if (reviewer.id === a.authorPersonId) return fail('FORBIDDEN', 'Recenzent musi byc inny niz autor', cid);
  return {
    ok: true,
    article: { ...a, state: 'published', trust: 'trusted', reviewedByPersonId: reviewer.id, publishedAt: now },
  };
}

export function retire(a: KbArticle, cid: string): KbResult {
  if (a.state !== 'published') return fail('CONFLICT', 'Wycofac mozna tylko opublikowany artykul', cid);
  return { ok: true, article: { ...a, state: 'retired' } };
}
