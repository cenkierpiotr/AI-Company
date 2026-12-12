import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { requireSession, CORE_INTERNAL_URL } from '../../../src/lib/session';
import {
  CompliancePageView,
  type ComplianceProcessorView,
  type ComplianceRopaView,
  type ComplianceSystemView,
} from '../../../src/components/CompliancePageView';

export const metadata: Metadata = { title: 'Zgodność' };

// M1-T13: panel zgodności (rejestr systemów AI, ROPA, dostawcy). Tylko admin;
// odczyt z API core jako zalogowany uzytkownik (cookie przekazywane dalej).
async function fetchSection<T>(path: string): Promise<{ data?: T; error?: string }> {
  const h = await headers();
  const cookie = h.get('cookie');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}${path}`, {
      headers: cookie ? { cookie } : {},
      cache: 'no-store',
    });
    if (!res.ok) return { error: `Nie udało się pobrać danych (${res.status}).` };
    return { data: (await res.json()) as T };
  } catch {
    return { error: 'Usługa rejestru zgodności jest chwilowo niedostępna.' };
  }
}

export default async function ComplianceAdminPage() {
  await requireSession('admin');
  const [systemsRes, ropaRes, processorsRes] = await Promise.all([
    fetchSection<{ systems: ComplianceSystemView[] }>('/api/v1/compliance/systems'),
    fetchSection<{ ropa: ComplianceRopaView[] }>('/api/v1/compliance/ropa'),
    fetchSection<{ processors: ComplianceProcessorView[] }>('/api/v1/compliance/processors'),
  ]);
  return (
    <CompliancePageView
      systems={systemsRes.data?.systems ?? []}
      ropa={ropaRes.data?.ropa ?? []}
      processors={processorsRes.data?.processors ?? []}
      errors={{
        systems: systemsRes.error,
        ropa: ropaRes.error,
        processors: processorsRes.error,
      }}
    />
  );
}
