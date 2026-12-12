import type { Metadata } from 'next';
import type { DashboardDto } from '../../src/dashboard/model';
import { coreGet } from '../../src/lib/server-fetch';
import { requireSession } from '../../src/lib/session';
import { OfficeView } from '../../src/office/OfficeView';
import { normalizeDrafts } from '../../src/ui/hr-model';

export const metadata: Metadata = { title: 'Biuro firmy' };

export default async function OfficePage() {
  await requireSession('viewer');
  const dash = await coreGet<DashboardDto>('/api/v1/dashboard');
  const drafts = await coreGet<unknown>('/api/v1/ai-hr/role-drafts');
  return (
    <section>
      <div className="pg-head">
        <div>
          <h1>Biuro firmy</h1>
          <p>Zobacz, kto pracuje w których działach i kto czeka na Twoją zgodę.</p>
        </div>
      </div>
      {dash.error ? <p role="alert">{dash.error}</p> : null}
      <OfficeView data={dash.data} drafts={normalizeDrafts(drafts.data ?? {})} />
    </section>
  );
}
