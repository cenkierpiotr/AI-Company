import type { Metadata } from 'next';
import { DashboardView } from '../src/dashboard/DashboardView';
import type { DashboardDto } from '../src/dashboard/model';
import { coreGet } from '../src/lib/server-fetch';
import { requireSession } from '../src/lib/session';

export const metadata: Metadata = { title: 'Pulpit' };

export default async function DashboardPage() {
  const session = await requireSession('viewer');
  const { data, error } = await coreGet<DashboardDto>('/api/v1/dashboard');
  return (
    <section>
      <div className="pg-head">
        <div>
          <h1>Pulpit</h1>
          <p className="muted">Twoja firma w jednym miejscu: co wymaga Twojej zgody i jak pracują agenci.</p>
        </div>
      </div>
      {error ? <p role="alert">{error}</p> : null}
      {data ? <DashboardView data={data} login={session.login} /> : error ? null : <p>Brak danych Pulpitu.</p>}
    </section>
  );
}
