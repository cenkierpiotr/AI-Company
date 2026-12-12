'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { markModuleDisabled } from './disabled-modules';

/** Zapisuje, że bieżący moduł jest wyłączony (nawigacja przestanie go pokazywać). */
export function ModuleDisabledMark() {
  const path = usePathname() ?? '';
  useEffect(() => {
    if (path) markModuleDisabled(path);
  }, [path]);
  return null;
}
