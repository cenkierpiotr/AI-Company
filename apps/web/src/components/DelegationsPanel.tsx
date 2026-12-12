'use client';

import type { FormEvent } from 'react';
import { Badge } from '../ui/components';
import { enumLabel } from '../ui/labels';
import { PageHeader, PersonChip, StateCard } from '../ui/ModuleFrame';
import { delegationApi, type NewDelegation } from '../api/teams';
import { useAction } from './useAction';

export interface DelegationView {
  id: string;
  from_person_id: string;
  to_person_id: string;
  scope: string;
  valid_from: string;
  valid_to: string;
  reason_code: string;
  created_by: string;
  revoked_at: string | null;
}

// Pola datetime-local (czas lokalny przegladarki) -> ISO UTC wymagane przez API.
export function buildDelegationPayload(v: Record<keyof NewDelegation, string>): NewDelegation {
  const iso = (s: string): string => {
    const t = new Date(s);
    if (!s || Number.isNaN(t.getTime())) throw new Error('Podaj poprawną datę i godzinę.');
    return t.toISOString();
  };
  return { ...v, from_person_id: v.from_person_id.trim(), to_person_id: v.to_person_id.trim(), valid_from: iso(v.valid_from), valid_to: iso(v.valid_to) };
}

const SCOPES = ['all', 'critical', 'attention', 'routine'];
const REASONS = ['vacation', 'sick_leave', 'business_trip', 'other'];

function RevokeButton({ id }: { id: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" disabled={busy} onClick={() => void run(() => delegationApi.revoke(id))}>
        Odwołaj
      </button>
      {error ? (
        <p role="alert" className="form-error mf-banner" data-tone="danger">
          {error}
        </p>
      ) : null}
    </>
  );
}

function CreateDelegationForm() {
  const { busy, error, run } = useAction();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const g = (k: string): string => String(d.get(k) ?? '');
    void run(async () =>
      delegationApi.create(
        buildDelegationPayload({ from_person_id: g('from_person_id'), to_person_id: g('to_person_id'), scope: g('scope'), valid_from: g('valid_from'), valid_to: g('valid_to'), reason_code: g('reason_code') }),
      ),
    );
  }
  return (
    <form onSubmit={onSubmit} className="form mf-form" noValidate>
      {error ? (
        <p role="alert" className="form-error mf-banner" data-tone="danger">
          {error}
        </p>
      ) : null}
      <div className="field">
        <label htmlFor="dlg-from">Zastępowana osoba (id)</label>
        <input id="dlg-from" name="from_person_id" type="text" required />
      </div>
      <div className="field">
        <label htmlFor="dlg-to">Zastępca (id)</label>
        <input id="dlg-to" name="to_person_id" type="text" required />
      </div>
      <div className="field">
        <label htmlFor="dlg-scope">Zakres</label>
        <select id="dlg-scope" name="scope" defaultValue="all">
          {SCOPES.map((s) => (
            <option key={s} value={s}>
              {enumLabel(s)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="dlg-reason">Powód</label>
        <select id="dlg-reason" name="reason_code" defaultValue="vacation">
          {REASONS.map((s) => (
            <option key={s} value={s}>
              {enumLabel(s)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor="dlg-from-date">Od</label>
        <input id="dlg-from-date" name="valid_from" type="datetime-local" required />
      </div>
      <div className="field">
        <label htmlFor="dlg-to-date">Do</label>
        <input id="dlg-to-date" name="valid_to" type="datetime-local" required />
      </div>
      <button type="submit" disabled={busy}>
        Utwórz zastępstwo
      </button>
    </form>
  );
}

export function DelegationsPanel({ delegations, error }: { delegations: DelegationView[]; error?: string }) {
  return (
    <section className="card mf-page">
      <PageHeader slug="zespoly" title="Zastępstwa" description="Kto kogo zastępuje i na jak długo." />
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && delegations.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="people" text="Brak aktywnych zastępstw." /> : null}
      {delegations.length > 0 ? (
        <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Zastępowany</th>
              <th>Zastępca</th>
              <th>Zakres</th>
              <th>Powód</th>
              <th>Od</th>
              <th>Do</th>
              <th>Akcja</th>
            </tr>
          </thead>
          <tbody>
            {delegations.map((d) => (
              <tr key={d.id}>
                <td data-label="Zastępowany">
                  <PersonChip id={d.from_person_id} name={`Osoba ${d.from_person_id.slice(0, 8)}`} kind="human" />
                </td>
                <td data-label="Zastępca">
                  <PersonChip id={d.to_person_id} name={`Osoba ${d.to_person_id.slice(0, 8)}`} kind="human" />
                </td>
                <td data-label="Zakres">
                  <Badge>{enumLabel(d.scope)}</Badge>
                </td>
                <td data-label="Powód">{enumLabel(d.reason_code)}</td>
                <td data-label="Od">{d.valid_from}</td>
                <td data-label="Do">{d.valid_to}</td>
                <td data-label="Akcja">
                  <RevokeButton id={d.id} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
      <h2>Nowe zastępstwo</h2>
      <CreateDelegationForm />
    </section>
  );
}
