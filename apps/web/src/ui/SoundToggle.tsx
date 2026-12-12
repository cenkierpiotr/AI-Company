'use client';

import { useEffect, useState } from 'react';
import { setSoundEnabled, soundEnabled } from './sound';
import { ToggleSwitch } from './ToggleSwitch';

/** "Dźwięki": domyślnie wyłączone, zapis w przeglądarce (sound.ts). */
export function SoundToggle() {
  const [on, setOn] = useState(false);
  useEffect(() => setOn(soundEnabled()), []);
  return (
    <ToggleSwitch
      id="pref-sound"
      label="Dźwięki"
      checked={on}
      onChange={(v) => {
        setOn(v);
        setSoundEnabled(v);
      }}
    />
  );
}
