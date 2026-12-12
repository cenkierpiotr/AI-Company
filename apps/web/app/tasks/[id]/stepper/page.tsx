import type { Metadata } from 'next';
import { LiveStepper } from '../../../../src/stepper/CognitiveStepper';
import { PageHeader } from '../../../../src/ui/ModuleFrame';
import { requireSession } from '../../../../src/lib/session';

export const metadata: Metadata = { title: 'Postęp zadania' };

export default async function TaskStepperPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession('viewer');
  const { id } = await params;
  return (
    <section className="mf-page">
      <PageHeader slug="tasks" title="Postęp zadania" description="Na żywo widać, co robi agent: odczyt, analiza, szkic i oczekiwanie na człowieka." />
      <LiveStepper taskId={id} />
    </section>
  );
}
