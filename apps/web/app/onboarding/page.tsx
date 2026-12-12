import type { Metadata } from 'next';
import type { DashboardDto } from '../../src/dashboard/model';
import { coreGet } from '../../src/lib/server-fetch';
import { requireSession } from '../../src/lib/session';
import { Onboarding } from '../../src/ui/Onboarding';

export const metadata: Metadata = { title: 'Pierwsze kroki' };

export default async function OnboardingPage() {
  await requireSession('viewer');
  const { data } = await coreGet<DashboardDto>('/api/v1/dashboard');
  return (
    <section>
      <div className="pg-head">
        <div>
          <h1>Pierwsze kroki</h1>
          <p>Cztery krótkie kroki, aby firma ruszyła. Każdy ma jedną akcję.</p>
        </div>
      </div>
      <Onboarding data={data} />
    </section>
  );
}
