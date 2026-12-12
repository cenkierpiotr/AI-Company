import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL } from '../lib/session';
import { fetchSection } from './fetch';
import type { ModuleViewState } from './model';

// Odczyt listy po stronie serwera Next (ciasteczka sesji do core). Brak endpointu = stan pusty z opisem; błędy sieci to stan error.
export async function loadModuleData(endpoint: string | null, listKey: string): Promise<ModuleViewState> {
  if (!endpoint) return { kind: 'empty' };
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  return fetchSection(CORE_INTERNAL_URL, cookie, { id: endpoint, title: endpoint, empty: '', path: `/api/v1/${endpoint}`, key: listKey });
}
