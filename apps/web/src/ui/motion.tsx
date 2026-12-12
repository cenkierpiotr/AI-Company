'use client';

import { LazyMotion, MotionConfig, domAnimation } from 'motion/react';
import { useEffect, type ReactNode } from 'react';

// Presety ruchu z DESIGN-SYSTEM.md (czasy w sekundach, easing jak tokeny CSS).
export const DUR = { instant: 0.09, fast: 0.16, base: 0.26, slow: 0.48, count: 0.9 } as const;
export const EASE_OUT = [0.22, 1, 0.36, 1] as const;
export const SPRING = { type: 'spring', stiffness: 260, damping: 24 } as const;
export const listItem = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0, transition: { duration: DUR.base, ease: EASE_OUT } },
  exit: { opacity: 0, x: 24, transition: { duration: DUR.fast } },
} as const;

export const MOTION_STORAGE_KEY = 'acos-motion';
export type MotionPref = 'system' | 'reduced';

/** Czyta zapisany wybór "Ogranicz animacje" i ustawia html[data-motion]. */
export function applyMotionPref(pref: MotionPref): void {
  if (pref === 'reduced') document.documentElement.setAttribute('data-motion', 'reduced');
  else document.documentElement.removeAttribute('data-motion');
}
export function readMotionPref(): MotionPref {
  try {
    return window.localStorage.getItem(MOTION_STORAGE_KEY) === 'reduced' ? 'reduced' : 'system';
  } catch {
    return 'system';
  }
}

/** Dostawca ruchu: LazyMotion (mały pakiet) + szanuje prefers-reduced-motion oraz przełącznik w Ustawieniach. */
/* eslint-disable @typescript-eslint/no-explicit-any */
export function MotionProvider({ children }: { children: ReactNode }) {
  useEffect(() => applyMotionPref(readMotionPref()), []);
  return (
    <LazyMotion features={domAnimation} strict>
      <MotionConfig reducedMotion="user">{children as any}</MotionConfig>
    </LazyMotion>
  );
}
