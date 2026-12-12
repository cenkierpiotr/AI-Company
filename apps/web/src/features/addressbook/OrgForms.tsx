'use client';

import type { FormEvent } from 'react';
import { mailboxApi, queueApi } from '../../api/address-book';
import { useAction } from '../../components/useAction';
import { buildMailboxPayload, buildMemberPayload, buildQueuePayload } from './model';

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

export function CreateMailboxForm() {
  const { busy, error, run } = useAction();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(e.currentTarget);
    void run(async () => mailboxApi.create(buildMailboxPayload(values)));
  }
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <ErrorLine error={error} />
      <div className="field">
        <label htmlFor="mb-code">Kod techniczny</label>
        <input id="mb-code" name="code" type="text" required maxLength={64} />
      </div>
      <div className="field">
        <label htmlFor="mb-name">Nazwa</label>
        <input id="mb-name" name="name" type="text" required maxLength={120} />
      </div>
      <div className="field">
        <label htmlFor="mb-kind">Rodzaj</label>
        <select id="mb-kind" name="kind" defaultValue="group">
          <option value="group">grupowa</option>
          <option value="functional">funkcyjna</option>
        </select>
      </div>
      <div className="field">
        <label htmlFor="mb-position">Id stanowiska (skrzynka funkcyjna, opcjonalnie)</label>
        <input id="mb-position" name="position_id" type="text" />
      </div>
      <button type="submit" disabled={busy}>
        Utwórz skrzynkę
      </button>
    </form>
  );
}

export function AssignMemberForm({ mailboxId }: { mailboxId: string }) {
  const { busy, error, run } = useAction();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(e.currentTarget);
    void run(async () => mailboxApi.assign(mailboxId, buildMemberPayload(values)));
  }
  const pid = `mbm-person-${mailboxId}`;
  const aid = `mbm-access-${mailboxId}`;
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <ErrorLine error={error} />
      <div className="field">
        <label htmlFor={pid}>Id osoby</label>
        <input id={pid} name="person_id" type="text" required />
      </div>
      <div className="field">
        <label htmlFor={aid}>Dostęp</label>
        <select id={aid} name="access" defaultValue="read">
          <option value="read">odczyt</option>
          <option value="write">zapis</option>
          <option value="manage">zarządzanie</option>
        </select>
      </div>
      <button type="submit" disabled={busy}>
        Dodaj członka
      </button>
    </form>
  );
}

export function UnassignMemberButton({ mailboxId, personId }: { mailboxId: string; personId: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void run(() => mailboxApi.unassign(mailboxId, personId))}>
        Usuń
      </button>
      <ErrorLine error={error} />
    </>
  );
}

export function ArchiveMailboxButton({ id }: { id: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void run(() => mailboxApi.archive(id))}>
        Archiwizuj
      </button>
      <ErrorLine error={error} />
    </>
  );
}

export function CreateQueueForm({ mailboxes }: { mailboxes: Array<{ id: string; code: string; name: string }> }) {
  const { busy, error, run } = useAction();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = formValues(e.currentTarget);
    void run(async () => queueApi.create(buildQueuePayload(values)));
  }
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <ErrorLine error={error} />
      <div className="field">
        <label htmlFor="q-name">Nazwa kolejki</label>
        <input id="q-name" name="name" type="text" required maxLength={120} />
      </div>
      <div className="field">
        <label htmlFor="q-mailbox">Skrzynka</label>
        <select id="q-mailbox" name="mailbox_id" defaultValue="">
          <option value="" disabled>
            wybierz
          </option>
          {mailboxes.map((m) => (
            <option key={m.id} value={m.id}>
              {m.code}
            </option>
          ))}
        </select>
      </div>
      {(
        [
          ['low', 'SLA niski (min)'],
          ['normal', 'SLA normalny (min)'],
          ['high', 'SLA wysoki (min)'],
          ['urgent', 'SLA pilny (min)'],
        ] as const
      ).map(([k, label]) => (
        <div className="field" key={k}>
          <label htmlFor={`q-sla-${k}`}>{label}</label>
          <input id={`q-sla-${k}`} name={`sla_${k}`} type="text" inputMode="numeric" />
        </div>
      ))}
      <button type="submit" disabled={busy}>
        Utwórz kolejkę
      </button>
    </form>
  );
}
