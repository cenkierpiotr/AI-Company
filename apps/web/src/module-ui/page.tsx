import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../lib/session';
import { fetchSection } from './fetch';
import { ModuleScreen } from './ModuleScreen';
import type { ModuleSpec, ModuleViewState } from './model';

/** Wspólna strona serwerowa modułu: sesja (approver+), równoległe pobranie sekcji, render. */
export async function ModulePage({ spec }: { spec: ModuleSpec }) {
  await requireSession('approver');
  const jar = await cookies();
  const cookie = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const entries = await Promise.all(spec.sections.map(async (s) => [s.id, await fetchSection(CORE_INTERNAL_URL, cookie, s)] as const));
  const states: Record<string, ModuleViewState> = Object.fromEntries(entries);
  return <ModuleScreen spec={spec} states={states} />;
}
