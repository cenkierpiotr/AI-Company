import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../../src/lib/session';
import { AddressBookDetail, type ContactView } from '../../../src/components/AddressBookView';

export const metadata: Metadata = { title: 'Kontakt' };

export default async function AddressBookDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requireSession('approver');
  const canEdit = session.role === 'admin';
  const { id } = await params;
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/address-book/${encodeURIComponent(id)}`, {
      headers: { cookie: cookieHeader },
      cache: 'no-store',
    });
    if (res.status === 404) return <AddressBookDetail contact={null} />;
    if (!res.ok) return <AddressBookDetail contact={null} error={`Nie udało się pobrać kontaktu (HTTP ${res.status}).`} />;
    return <AddressBookDetail contact={(await res.json()) as ContactView} canEdit={canEdit} />;
  } catch {
    return <AddressBookDetail contact={null} error="Nie udało się połączyć z serwerem." />;
  }
}
