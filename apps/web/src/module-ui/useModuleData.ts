'use client';

import { useCallback, useState } from 'react';
import { apiFetch } from '../api/client';
import { stateFromError, stateFromResponse, type ModuleViewState } from './model';

// Wspólny hook: wywołanie API na żądanie, stan widoku (ładowanie, pusty, błąd, moduł wyłączony). Dane tylko z API.
export function useModuleData() {
  const [state, setState] = useState<ModuleViewState>({ kind: 'idle' });
  const run = useCallback(async (path: string, init?: { method?: string; body?: unknown }) => {
    setState({ kind: 'loading' });
    try {
      setState(stateFromResponse(await apiFetch<unknown>(path, init)));
    } catch (e) {
      setState(stateFromError(e));
    }
  }, []);
  return { state, run };
}
