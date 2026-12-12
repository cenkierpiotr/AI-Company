'use client';

import { useEffect } from 'react';

// Rejestruje service worker (M2-T07). Subskrypcja Web Push wymaga trasy HTTP core i klucza VAPID (poza zakresem tego kroku).
export function PwaRegister(): null {
  useEffect(() => {
    if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
  }, []);
  return null;
}
