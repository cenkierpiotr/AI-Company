import type { ContactPayload, NewMailbox, NewMailboxMember, NewQueue } from '../features/addressbook/model';
import { apiFetch } from './client';

// Wywolania istniejacych tras core: ksiazka adresowa (T04), skrzynki (T05), kolejki dzialowe (T06). Zapis tylko admin.

export const addressBookApi = {
  create: (b: Partial<ContactPayload>) => apiFetch<unknown>('/api/v1/address-book', { method: 'POST', body: b }),
  update: (id: string, b: Partial<ContactPayload>) => apiFetch<unknown>(`/api/v1/address-book/${encodeURIComponent(id)}`, { method: 'PATCH', body: b }),
  archive: (id: string) => apiFetch<unknown>(`/api/v1/address-book/${encodeURIComponent(id)}`, { method: 'DELETE' }),
};

export const mailboxApi = {
  create: (b: NewMailbox) => apiFetch<unknown>('/api/v1/mailboxes', { method: 'POST', body: b }),
  assign: (id: string, b: NewMailboxMember) => apiFetch<unknown>(`/api/v1/mailboxes/${encodeURIComponent(id)}/members`, { method: 'POST', body: b }),
  unassign: (id: string, personId: string) =>
    apiFetch<unknown>(`/api/v1/mailboxes/${encodeURIComponent(id)}/members/${encodeURIComponent(personId)}`, { method: 'DELETE' }),
  archive: (id: string) => apiFetch<unknown>(`/api/v1/mailboxes/${encodeURIComponent(id)}/archive`, { method: 'POST' }),
};

export const queueApi = {
  create: (b: NewQueue) => apiFetch<unknown>('/api/v1/dept-queues', { method: 'POST', body: b }),
};
