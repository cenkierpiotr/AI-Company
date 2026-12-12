'use client';

import type { FormEvent } from 'react';
import { addressBookApi } from '../../api/address-book';
import { useAction } from '../../components/useAction';
import { buildContactPayload, CONTACT_CHANNEL_VALUES } from './model';

const CHANNEL_LABEL: Record<string, string> = { email: 'e-mail', sms: 'SMS', phone: 'telefon', chat: 'czat' };

// Minimalny widok kontaktu potrzebny do wartosci poczatkowych (zgodny z ContactView).
export interface EditableContact {
  id: string;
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
}

function ErrorLine({ error }: { error: string | undefined }) {
  return error ? (
    <p role="alert" className="form-error">
      {error}
    </p>
  ) : null;
}

function formValues(form: HTMLFormElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of new FormData(form).entries()) out[k] = typeof v === 'string' ? v : '';
  return out;
}

export function ContactEditForm({ contact }: { contact?: EditableContact }) {
  const { busy, error, run } = useAction();
  const editing = contact !== undefined;
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(e.currentTarget);
    void run(async () => {
      const payload = buildContactPayload(values, editing ? 'update' : 'create');
      return editing ? addressBookApi.update(contact.id, payload) : addressBookApi.create(payload);
    });
  }
  const p = editing ? `ab-${contact.id}` : 'ab';
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <h2>{editing ? 'Edycja kontaktu' : 'Nowy kontakt'}</h2>
      <ErrorLine error={error} />
      {editing ? null : (
        <>
          <div className="field">
            <label htmlFor={`${p}-kind`}>Rodzaj</label>
            <select id={`${p}-kind`} name="kind" defaultValue="human">
              <option value="human">człowiek</option>
              <option value="agent">agent</option>
              <option value="mailbox">skrzynka</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor={`${p}-agent-id`}>Id agenta (tylko dla rodzaju agent)</label>
            <input id={`${p}-agent-id`} name="agent_id" type="text" />
          </div>
        </>
      )}
      <div className="field">
        <label htmlFor={`${p}-first-name`}>Imię</label>
        <input id={`${p}-first-name`} name="first_name" type="text" required maxLength={254} defaultValue={contact?.first_name ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-last-name`}>Nazwisko</label>
        <input id={`${p}-last-name`} name="last_name" type="text" required maxLength={254} defaultValue={contact?.last_name ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-job-title`}>Stanowisko</label>
        <input id={`${p}-job-title`} name="job_title" type="text" maxLength={120} defaultValue={contact?.job_title ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-department`}>Dział</label>
        <input id={`${p}-department`} name="department" type="text" maxLength={120} defaultValue={contact?.department ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-email`}>E-mail</label>
        <input id={`${p}-email`} name="email" type="email" maxLength={254} defaultValue={contact?.email ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-phone`}>Telefon</label>
        <input id={`${p}-phone`} name="phone" type="tel" maxLength={254} defaultValue={contact?.phone ?? ''} />
      </div>
      <fieldset className="field">
        <legend>Kanały kontaktu</legend>
        {CONTACT_CHANNEL_VALUES.map((c) => (
          <label key={c} htmlFor={`${p}-ch-${c}`}>
            <input id={`${p}-ch-${c}`} name={`channel_${c}`} type="checkbox" defaultChecked={contact?.channels?.includes(c) ?? false} /> {CHANNEL_LABEL[c]}
          </label>
        ))}
      </fieldset>
      <div className="field">
        <label htmlFor={`${p}-preferred`}>Kanał preferowany</label>
        <select id={`${p}-preferred`} name="preferred_channel" defaultValue={contact?.preferred_channel ?? ''}>
          <option value="">brak</option>
          {CONTACT_CHANNEL_VALUES.map((c) => (
            <option key={c} value={c}>
              {CHANNEL_LABEL[c]}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${p}-personality`}>Profil osobowościowy (tylko agent)</label>
        <textarea id={`${p}-personality`} name="personality_profile" maxLength={1000} defaultValue={contact?.personality_profile ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-style`}>Styl komunikacji (tylko agent)</label>
        <textarea id={`${p}-style`} name="communication_style" maxLength={1000} defaultValue={contact?.communication_style ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-photo-ref`}>Zdjęcie (id pliku z fotostore)</label>
        <input id={`${p}-photo-ref`} name="photo_ref" type="text" defaultValue={contact?.photo_ref ?? ''} />
      </div>
      <div className="field">
        <label htmlFor={`${p}-min-role`}>Minimalna rola widoczności</label>
        <select id={`${p}-min-role`} name="min_role" defaultValue={contact?.min_role ?? 'approver'}>
          <option value="approver">approver</option>
          <option value="compliance">compliance</option>
          <option value="admin">admin</option>
        </select>
      </div>
      <button type="submit" disabled={busy}>
        {editing ? 'Zapisz zmiany' : 'Dodaj kontakt'}
      </button>
    </form>
  );
}

export function ArchiveContactButton({ id }: { id: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void run(() => addressBookApi.archive(id))}>
        Archiwizuj
      </button>
      <ErrorLine error={error} />
    </>
  );
}
