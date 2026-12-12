import type { LineageRecord } from './store.js';

// Wykrywanie cykli w rodowodzie wiadomosci (bez tresci). Zwraca powod albo null.
export type LoopReason = 'lineage_cycle' | 'duplicate_causation';

export interface LoopLookup {
  getLineage(id: string): Promise<LineageRecord | null>;
  findByCausation(threadId: string, causationId: string): Promise<LineageRecord[]>;
}

export interface NewMessage {
  id: string;
  threadId: string;
  causationId: string;
  from: { kind: string; id: string };
  to: { kind: string; id: string };
}

const same = (a: { kind: string; id: string }, b: { kind: string; id: string }): boolean =>
  a.kind === b.kind && a.id === b.id;

export async function detectLoop(lookup: LoopLookup, msg: NewMessage, maxHops = 64): Promise<LoopReason | null> {
  // 1) Ten sam causation_id uzyty drugi raz w watku przez ta sama pare (powtorka) lub pare odwrocona (ping-pong).
  // Fan-out jednego rodzica do roznych adresatow nie jest cyklem.
  const siblings = await lookup.findByCausation(msg.threadId, msg.causationId);
  for (const s of siblings) {
    if (s.id === msg.id) return 'duplicate_causation';
    const samePair = same(s.from, msg.from) && same(s.to, msg.to);
    const reversed = same(s.from, msg.to) && same(s.to, msg.from);
    if (samePair || reversed) return 'duplicate_causation';
  }
  // 2) Wedrowka po przodkach: powtorzony wezel lub wlasne id wsrod przodkow to cykl.
  const seen = new Set<string>([msg.id]);
  let cursor: string | null = msg.causationId;
  for (let i = 0; cursor !== null && i < maxHops; i += 1) {
    if (seen.has(cursor)) return 'lineage_cycle';
    seen.add(cursor);
    const rec = await lookup.getLineage(cursor);
    cursor = rec ? rec.causationId : null;
  }
  return null;
}
