import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { coreGet } from '../../../src/lib/server-fetch';
import { StateCard } from '../../../src/ui/ModuleFrame';
import { CanvasEditor, type CanvasDocView } from '../../../src/canvas/CanvasEditor';

export const metadata: Metadata = { title: 'Canvas' };

export default async function CanvasPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession('approver');
  const { id } = await params;
  const r = await coreGet<CanvasDocView>(`/api/v1/canvas/${encodeURIComponent(id)}`);
  if (!r.data) {
    return (
      <section className="card mf-page">
        <StateCard kind="error" role="alert" testId="state-error" text={r.error ?? 'Nie ma takiego dokumentu canvas.'} />
      </section>
    );
  }
  return <CanvasEditor doc={r.data} />;
}
