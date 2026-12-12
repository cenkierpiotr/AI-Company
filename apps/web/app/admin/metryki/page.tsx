import type { Metadata } from 'next';
import { MetricsPanel } from '../../../src/inbox/MetricsPanel';
import { PageHeader } from '../../../src/ui/ModuleFrame';
import { requireSession } from '../../../src/lib/session';

export const metadata: Metadata = { title: 'Metryki decyzji' };

export default async function MetricsPage() {
  await requireSession('compliance');
  return (
    <section className="mf-page">
      <PageHeader slug="metryki" title="Metryki decyzji" />
      <MetricsPanel />
    </section>
  );
}
