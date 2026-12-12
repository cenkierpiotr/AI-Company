import { Badge } from '../ui/components';
import { PageHeader, PersonAvatar, StateCard } from '../ui/ModuleFrame';
import { ArchiveContactButton, ContactEditForm } from '../features/addressbook/ContactForms';

// OIC-T04: ksiazka adresowa (lista i szczegoly). Dane z API; mail i telefon null dla rol ponizej compliance.

export interface ContactView {
  id: string;
  kind: 'human' | 'agent' | 'mailbox';
  first_name: string | null;
  last_name: string | null;
  email: string | null;
  phone: string | null;
  photo_ref: string | null;
  job_title: string | null;
  department: string | null;
  min_role: 'approver' | 'compliance' | 'admin';
  channels?: string[];
  preferred_channel?: string | null;
  personality_profile?: string | null;
  communication_style?: string | null;
  archived: boolean;
}

const KIND_PL: Record<ContactView['kind'], string> = { human: 'człowiek', agent: 'agent', mailbox: 'skrzynka' };
const CHANNEL_PL: Record<string, string> = { email: 'e-mail', sms: 'SMS', phone: 'telefon', chat: 'czat' };
const channelsLabel = (c: ContactView): string =>
  (c.channels ?? []).map((x) => (CHANNEL_PL[x] ?? x) + (x === c.preferred_channel ? ' (preferowany)' : '')).join(', ');
const dash = (v: string | null): string => (v && v.length > 0 ? v : '-');
const fullName = (c: ContactView): string => [c.first_name, c.last_name].filter(Boolean).join(' ') || '(bez nazwy)';

export interface AddressBookListProps {
  contacts: ContactView[];
  error?: string;
  canEdit?: boolean;
}

export function AddressBookList({ contacts, error, canEdit = false }: AddressBookListProps) {
  return (
    <section className="card mf-page">
      <PageHeader glyph="people" title="Książka adresowa" description="Ludzie, agenci AI i skrzynki firmy w jednym miejscu." />
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && contacts.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="book" text="Brak kontaktów." /> : null}
      {contacts.length > 0 ? (
        <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Nazwa</th>
              <th>Rodzaj</th>
              <th>Stanowisko</th>
              <th>Dział</th>
            </tr>
          </thead>
          <tbody>
            {contacts.map((c) => (
              <tr key={c.id}>
                <td data-label="Nazwa">
                  <span className="mf-person">
                    <PersonAvatar id={c.id} name={fullName(c)} kind={c.kind === 'agent' ? 'ai' : 'human'} size="md" photoRef={c.photo_ref} />
                    <a href={`/ksiazka-adresowa/${c.id}`}>{fullName(c)}</a>
                  </span>
                </td>
                <td data-label="Rodzaj">
                  <Badge>{KIND_PL[c.kind]}</Badge>
                </td>
                <td data-label="Stanowisko">{dash(c.job_title)}</td>
                <td data-label="Dział">{dash(c.department)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
      {canEdit ? <ContactEditForm /> : null}
    </section>
  );
}

export interface AddressBookDetailProps {
  contact: ContactView | null;
  error?: string;
  canEdit?: boolean;
}

export function AddressBookDetail({ contact, error, canEdit = false }: AddressBookDetailProps) {
  if (error || !contact) {
    return (
      <section className="card mf-page">
        <StateCard kind="error" role="alert" testId="state-error" text={error ?? 'Nie ma takiego kontaktu.'} />
        <p>
          <a href="/ksiazka-adresowa">Wróć do listy</a>
        </p>
      </section>
    );
  }
  return (
    <section className="card mf-page">
      <header className="mf-head">
        <PersonAvatar id={contact.id} name={fullName(contact)} kind={contact.kind === 'agent' ? 'ai' : 'human'} size="lg" photoRef={contact.photo_ref} />
        <div className="mf-head-t">
          <h1 id="mod-title">{fullName(contact)}</h1>
          <p className="muted">{[KIND_PL[contact.kind], contact.job_title].filter(Boolean).join(', ')}</p>
        </div>
      </header>
      <dl className="mf-dl">
        <dt>Rodzaj</dt>
        <dd>{KIND_PL[contact.kind]}</dd>
        <dt>Stanowisko</dt>
        <dd>{dash(contact.job_title)}</dd>
        <dt>Dział</dt>
        <dd>{dash(contact.department)}</dd>
        <dt>E-mail</dt>
        <dd>{contact.email ?? 'ukryty dla Twojej roli'}</dd>
        <dt>Telefon</dt>
        <dd>{contact.phone ?? 'ukryty dla Twojej roli'}</dd>
        <dt>Kanały kontaktu</dt>
        <dd>{dash(channelsLabel(contact))}</dd>
        <dt>Profil osobowościowy</dt>
        <dd>{dash(contact.personality_profile ?? null)}</dd>
        <dt>Styl komunikacji</dt>
        <dd>{dash(contact.communication_style ?? null)}</dd>
        <dt>Zdjęcie (referencja)</dt>
        <dd>{dash(contact.photo_ref)}</dd>
      </dl>
      {canEdit ? (
        <>
          <ContactEditForm contact={contact} />
          <ArchiveContactButton id={contact.id} />
        </>
      ) : null}
      <p>
        <a href="/ksiazka-adresowa">Wróć do listy</a>
      </p>
    </section>
  );
}
