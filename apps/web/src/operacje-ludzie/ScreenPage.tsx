import type { Metadata } from 'next';
import { requireSession } from '../lib/session';
import { loadModuleData } from '../module-ui/server';
import { ModuleScreen } from './ModuleScreen';
import { screenBySlug } from './screens';

export function screenMetadata(slug: string): Metadata {
  return { title: screenBySlug(slug).navLabel };
}

// Wspólna strona serwerowa: sesja z wymaganą rolą, potem odczyt każdej sekcji z API (równolegle).
export async function ScreenPage({ slug }: { slug: string }) {
  const screen = screenBySlug(slug);
  await requireSession(screen.minRole);
  const states = await Promise.all(screen.sections.map((s) => loadModuleData(s.endpoint, s.listKey)));
  return <ModuleScreen screen={screen} states={states} />;
}
