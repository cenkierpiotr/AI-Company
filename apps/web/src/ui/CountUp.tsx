'use client';

import { animate, useReducedMotion } from 'motion/react';
import { useEffect, useState } from 'react';
import { DUR } from './motion';

/** Licznik: SSR i ograniczony ruch pokazują wartość końcową; po hydracji zlicza od zera. */
export function CountUp({ value, format }: { value: number; format?: (n: number) => string }) {
  const reduced = useReducedMotion();
  const [shown, setShown] = useState(value);
  useEffect(() => {
    const off = document.documentElement.getAttribute('data-motion') === 'reduced';
    if (reduced || off || !Number.isFinite(value)) {
      setShown(value);
      return;
    }
    const controls = animate(Math.max(0, value * 0.85), value, { duration: DUR.count, ease: 'easeOut', onUpdate: (v) => setShown(v) });
    return () => controls.stop();
  }, [value, reduced]);
  const fmt = format ?? ((n: number) => String(Math.round(n)));
  return <span>{fmt(shown)}</span>;
}
