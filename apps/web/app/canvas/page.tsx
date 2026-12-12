import type { Metadata } from 'next';
import { PageHeader } from '../../src/ui/ModuleFrame';
import { requireSession } from '../../src/lib/session';
import { DocumentList } from '../../src/stepper/DocumentList';

export const metadata: Metadata = { title: 'Canvas' };

export default async function CanvasIndexPage() {
  await requireSession('approver');
  return (
    <section className="card mf-page">
      <PageHeader slug="canvas" title="Canvas" description="Wspólna przestrzeń pracy człowiek-agent. Wybierz dokument z listy." />
      <DocumentList />
    </section>
  );
}
