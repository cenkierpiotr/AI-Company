import type { Metadata } from 'next';
import { EconomicsPanel } from '../../../src/metrics/EconomicsPanel';
import { PageHeader } from '../../../src/ui/ModuleFrame';
import { requireSession } from '../../../src/lib/session';

export const metadata: Metadata = { title: 'Ekonomia' };

export default async function EconomicsPage() {
  await requireSession('compliance');
  return (
    <section className="mf-page">
      <PageHeader slug="ekonomia" title="Koszt na fakturę i czas na decyzję" />
      <EconomicsPanel />
    </section>
  );
}
