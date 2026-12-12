import type { Metadata } from 'next';
import { cookies } from 'next/headers';
import { CORE_INTERNAL_URL, requireSession } from '../../src/lib/session';
import { MailboxesPanel, QueuesPanel, type MailboxView, type QueueView } from '../../src/features/addressbook/OrgPanels';
import { AddressBookList, type ContactView } from '../../src/components/AddressBookView';

export const metadata: Metadata = { title: 'Książka adresowa' };

async function fetchContacts(cookieHeader: string): Promise<{ contacts: ContactView[]; error?: string }> {
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}/api/v1/address-book`, { headers: { cookie: cookieHeader }, cache: 'no-store' });
    if (!res.ok) return { contacts: [], error: `Nie udało się pobrać książki adresowej (HTTP ${res.status}).` };
    const body = (await res.json()) as { contacts?: ContactView[] };
    return { contacts: body.contacts ?? [] };
  } catch {
    return { contacts: [], error: 'Nie udało się połączyć z serwerem.' };
  }
}

async function fetchList<T>(path: string, key: string, cookieHeader: string): Promise<{ items: T[]; error?: string }> {
  try {
    const res = await fetch(`${CORE_INTERNAL_URL}${path}`, { headers: { cookie: cookieHeader }, cache: 'no-store' });
    if (!res.ok) return { items: [], error: `Nie udało się pobrać danych (HTTP ${res.status}).` };
    const body = (await res.json()) as Record<string, T[] | undefined>;
    return { items: body[key] ?? [] };
  } catch {
    return { items: [], error: 'Nie udało się połączyć z serwerem.' };
  }
}

export default async function AddressBookPage() {
  const session = await requireSession('approver');
  const canEdit = session.role === 'admin';
  const jar = await cookies();
  const cookieHeader = jar
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  const { contacts, error } = await fetchContacts(cookieHeader);
  const mb = await fetchList<MailboxView>('/api/v1/mailboxes', 'mailboxes', cookieHeader);
  const qs = await fetchList<QueueView>('/api/v1/dept-queues', 'queues', cookieHeader);
  return (
    <>
      <AddressBookList contacts={contacts} canEdit={canEdit} {...(error ? { error } : {})} />
      <MailboxesPanel mailboxes={mb.items} canEdit={canEdit} {...(mb.error ? { error: mb.error } : {})} />
      <QueuesPanel queues={qs.items} mailboxes={mb.items} canEdit={canEdit} {...(qs.error ? { error: qs.error } : {})} />
    </>
  );
}
