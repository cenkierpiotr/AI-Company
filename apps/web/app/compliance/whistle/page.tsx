import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../../src/lib/session';
import { PageHeader } from '../../../src/ui/ModuleFrame';
import { WhistlePanel } from '../../../src/components/WhistlePanel';
import type { WhistleReportListed } from '@acos/contracts';

export const metadata: Metadata = { title: 'Zgłoszenia nieprawidłowości' };

// Lista zgłoszeń dla roli wskazanej w ustawieniach (whistle_access_role; domyślnie compliance).
async function fetchReports(cookieHeader: string): Promise<WhistleReportListed[]> {
  const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/whistle/reports`, {
    headers: { cookie: cookieHeader },
    cache: 'no-store',
  });
  if (!res.ok) return [];
  const body = (await res.json()) as { reports?: WhistleReportListed[] };
  return body.reports ?? [];
}

export default async function ComplianceWhistlePage() {
  await requireSession('compliance');
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const reports = await fetchReports(cookieHeader);

  return (
    <section className="card mf-page">
      <PageHeader
        slug="compliance"
        title="Zgłoszenia nieprawidłowości"
        description="Treść zgłoszenia jest zaszyfrowana kluczem instancji i deszyfrowuje się dopiero przy odczycie. Potwierdzenie przyjęcia wypełnia ustawowy termin 7 dni od otrzymania."
      />
      <WhistlePanel reports={reports} />
    </section>
  );
}
