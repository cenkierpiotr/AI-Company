import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../../src/lib/session';
import { DelegationsPanel, type DelegationView } from '../../../src/components/DelegationsPanel';

export const metadata: Metadata = { title: 'Zastępstwa' };

async function fetchDelegations(cookieHeader: string): Promise<{ delegations: DelegationView[]; error?: string }> {
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/org/delegations`, { headers: { cookie: cookieHeader }, cache: 'no-store' });
    if (!res.ok) return { delegations: [], error: `Nie udało się pobrać zastępstw (HTTP ${res.status}).` };
    const body = (await res.json()) as { delegations?: DelegationView[] };
    return { delegations: body.delegations ?? [] };
  } catch {
    return { delegations: [], error: 'Nie udało się połączyć z serwerem.' };
  }
}

export default async function DelegationsPage() {
  await requireSession('admin');
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const { delegations, error } = await fetchDelegations(cookieHeader);
  return <DelegationsPanel delegations={delegations} {...(error ? { error } : {})} />;
}
