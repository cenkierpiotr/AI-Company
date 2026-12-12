import { createHash } from 'node:crypto';
import type { InboxDraftRecord } from '../inbox/store.js';

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${stable(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v) ?? 'null';
}

/** SHA-256 (hex) kanonicznej postaci szkicu: to dokladnie to, co czlowiek widzi i zatwierdza (WYSIWYA). */
export function payloadHash(draft: Pick<InboxDraftRecord, 'type' | 'taint' | 'payload'>): string {
  return createHash('sha256')
    .update(stable({ type: draft.type, taint: draft.taint, payload: draft.payload }))
    .digest('hex');
}
