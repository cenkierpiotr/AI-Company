import type { Metadata } from 'next';
import type { DashboardDto } from '../../src/dashboard/model';
import { coreGet } from '../../src/lib/server-fetch';
import { requireSession } from '../../src/lib/session';
import { ReportView } from '../../src/dashboard/ReportView';

export const metadata: Metadata = { title: 'Raport poranny' };

export default async function ReportPage() {
  await requireSession('viewer');
  const { data, error } = await coreGet<DashboardDto>('/api/v1/dashboard');
  return (
    <section>
      <div className="pg-head">
        <div>
          <h1>Raport poranny</h1>
          <p>Co zrobili agenci i co wymaga Twojej uwagi.</p>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      <ReportView data={data} />
    </section>
  );
}
