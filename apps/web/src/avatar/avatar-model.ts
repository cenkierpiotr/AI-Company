// Logika awatara (czysta, testowalna). Kopia lustrzana: apps/studio/src/avatar/avatar-model.ts (studio ma osobny React 18).
export type AvatarSize = 'sm' | 'md' | 'lg';
export type AvatarKind = 'ai' | 'human';

export const AVATAR_PX: Record<AvatarSize, number> = { sm: 24, md: 40, lg: 72 };

export function hashId(id: string): number {
  let h = 2166136261;
  for (const ch of id) {
    h ^= ch.codePointAt(0) ?? 0;
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

/** Deterministyczny kolor tla po id (HSL, stala jasnosc dla kontrastu bialego tekstu). */
export function avatarColor(id: string): string {
  return `hsl(${hashId(id) % 360} 48% 38%)`;
}

export function initials(name: string): string {
  const parts = name
    .replace(/^(Agent|Agentka)\s+/i, '')
    .split(/[\s\-_]+/)
    .filter((p) => /\p{L}/u.test(p));
  const first = parts[0]?.[0];
  const second = parts.length > 1 ? parts[parts.length - 1]?.[0] : undefined;
  const out = `${first ?? ''}${second ?? ''}`.toLocaleUpperCase('pl-PL');
  return out === '' ? '?' : out;
}

/** Endpoint rdzenia serwujacy zdjecie po photo_ref (UUID agent_photos.id). */
export const PHOTO_SERVE_PREFIX = '/api/v1/identity-photos';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Zrodlo zdjecia: UUID photo_ref -> endpoint rdzenia; jawny URL/sciezka z photo_ref, inaczej null (awatar AI dostaje portret z puli w Avatar.tsx). */
export function photoSrc(id: string, kind: AvatarKind, photoRef?: string | null): string | null {
  if (photoRef && UUID_RE.test(photoRef)) return `${PHOTO_SERVE_PREFIX}/${photoRef.toLowerCase()}/image`;
  // R1-QS-06: tylko własne ścieżki; bez zewnętrznych URL i adresów protocol-relative (//host).
  if (photoRef && /^\/(ui\/avatars|api\/v1\/identity-photos)\/[\w./-]+$/.test(photoRef) && !photoRef.includes('..')) return photoRef;
  return null;
}

export function avatarLabel(name: string, kind: AvatarKind): string {
  return kind === 'ai' ? `${name} (pracownik AI)` : name;
}
