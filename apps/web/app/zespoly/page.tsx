import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../src/lib/session';
import { TeamsView, type TeamView } from '../../src/components/TeamsView';

export const metadata: Metadata = { title: 'Zespoły' };

async function fetchTeams(cookieHeader: string): Promise<{ teams: TeamView[]; error?: string }> {
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/teams`, { headers: { cookie: cookieHeader }, cache: 'no-store' });
    if (!res.ok) return { teams: [], error: `Nie udało się pobrać zespołów (HTTP ${res.status}).` };
    const body = (await res.json()) as { teams?: TeamView[] };
    return { teams: body.teams ?? [] };
  } catch {
    return { teams: [], error: 'Nie udało się połączyć z serwerem.' };
  }
}

async function fetchNames(cookieHeader: string): Promise<Record<string, string>> {
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/address-book`, { headers: { cookie: cookieHeader }, cache: 'no-store', signal: AbortSignal.timeout(5000) });
    if (!res.ok) return {};
    const body = (await res.json()) as { contacts?: { id: string; first_name: string | null; last_name: string | null }[] };
    return Object.fromEntries((body.contacts ?? []).map((c) => [c.id, [c.first_name, c.last_name].filter(Boolean).join(' ')]).filter(([, n]) => n));
  } catch {
    return {};
  }
}

export default async function TeamsPage() {
  const session = await requireSession('approver');
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const [{ teams, error }, names] = await Promise.all([fetchTeams(cookieHeader), fetchNames(cookieHeader)]);
  return <TeamsView teams={teams} names={names} canEdit={session.role === 'admin'} {...(error ? { error } : {})} />;
}
