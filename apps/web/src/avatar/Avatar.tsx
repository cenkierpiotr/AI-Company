'use client';
import { useState } from 'react';
import { portraitFor, portraitSrc } from '../ui/agent-identity';
import { AVATAR_PX, avatarLabel, hashId, initials, photoSrc, type AvatarKind, type AvatarSize } from './avatar-model';

export interface AvatarProps {
  id: string;
  name: string;
  kind?: AvatarKind;
  size?: AvatarSize;
  photoRef?: string | null;
}

// Wspolny awatar: zdjecie (lazy) albo inicjaly w kolorze po id; plakietka "AI" odroznia pracownika AI od czlowieka.
export function Avatar({ id, name, kind = 'human', size = 'md', photoRef }: AvatarProps) {
  const [failed, setFailed] = useState(false);
  const px = AVATAR_PX[size];
  const explicit = photoSrc(id, kind, photoRef);
  const src = failed ? null : (explicit ?? (kind === 'ai' ? portraitSrc(portraitFor(id).n, px > 48 ? 192 : 96) : null));
  // Bez atrybutów style (CSP): rozmiar i kolor przez klasy (avatar-sm/md/lg, avatar-h0..h11).
  return (
    <span className={`avatar avatar-${size} avatar-${kind}`} role="img" aria-label={avatarLabel(name, kind)} data-kind={kind} title={kind === 'ai' ? 'Obraz wygenerowany przez AI' : undefined}>
      {src ? (
        <img src={src} alt="" loading="lazy" decoding="async" width={px} height={px} onError={() => setFailed(true)} />
      ) : (
        <span aria-hidden="true" className={`avatar-initials avatar-h${hashId(id) % 12}`}>
          {initials(name)}
        </span>
      )}
      {kind === 'ai' ? (
        <span aria-hidden="true" className="avatar-ai">
          AI
        </span>
      ) : null}
    </span>
  );
}
