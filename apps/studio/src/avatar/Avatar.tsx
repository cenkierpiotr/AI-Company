import { useState } from 'react';
import { AVATAR_PX, avatarColor, avatarLabel, initials, photoSrc, type AvatarKind, type AvatarSize } from './avatar-model';

export interface AvatarProps {
  id: string;
  name: string;
  kind?: AvatarKind;
  size?: AvatarSize;
  photoRef?: string | null;
}

// Wspolny awatar Studio: zdjecie (lazy) albo inicjaly w kolorze po id; plakietka "AI" dla pracownika AI.
export function Avatar({ id, name, kind = 'human', size = 'md', photoRef }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const px = AVATAR_PX[size] * (size === 'lg' ? 1.4 : 1); // Studio jest nagrywane w 1080p, wieksze miniatury
  const src = failed ? null : photoSrc(id, kind, photoRef);
  return (
    <span
      role="img"
      aria-label={avatarLabel(name, kind)}
      data-kind={kind}
      className="relative inline-flex shrink-0"
      style={{ width: px, height: px }}
    >
      {src ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          width={px}
          height={px}
          onError={() => setFailed(true)}
          className="rounded-full object-cover ring-2 ring-white/10"
          style={{ width: px, height: px }}
        />
      ) : (
        <span
          aria-hidden="true"
          className="inline-flex items-center justify-center rounded-full font-semibold text-white ring-2 ring-white/10"
          style={{ width: px, height: px, background: avatarColor(id), fontSize: Math.round(px * 0.4) }}
        >
          {initials(name)}
        </span>
      )}
      {kind === 'ai' ? (
        <span
          aria-hidden="true"
          className="absolute -bottom-1 -right-1 rounded-md bg-indigo-600 px-1 font-bold leading-none text-white"
          style={{ fontSize: Math.max(10, Math.round(px * 0.26)) }}
        >
          AI
        </span>
      ) : null}
    </span>
  );
}

/** Heurystyka scenariuszy: pracownicy AI maja nazwe "Agent ...". */
export const kindOfName = (name: string): AvatarKind => (/^Agent\b/.test(name) ? 'ai' : 'human');
