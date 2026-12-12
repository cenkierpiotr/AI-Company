'use client';

import { useEffect, useState } from 'react';
import { MOTION_STORAGE_KEY, applyMotionPref, readMotionPref } from './motion';
import { ToggleSwitch } from './ToggleSwitch';

/** "Ogranicz animacje": nadpisuje systemową preferencję (zapis w przeglądarce). */
export function MotionToggle() {
  const [reduced, setReduced] = useState(false);
  useEffect(() => setReduced(readMotionPref() === 'reduced'), []);
  return (
    <ToggleSwitch
      id="pref-reduced-motion"
      label="Ogranicz animacje"
      checked={reduced}
      onChange={(v) => {
        setReduced(v);
        applyMotionPref(v ? 'reduced' : 'system');
        try {
          if (v) window.localStorage.setItem(MOTION_STORAGE_KEY, 'reduced');
          else window.localStorage.removeItem(MOTION_STORAGE_KEY);
        } catch {
          /* brak dostępu do localStorage: ustawienie działa do końca sesji strony */
        }
      }}
    />
  );
}
