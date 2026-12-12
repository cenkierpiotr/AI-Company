'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { apiFetch } from '../api/client';
import { teamApi } from '../api/teams';
import { Avatar } from '../avatar/Avatar';
import { AgentAvatar } from '../ui/components';
import { useAction } from './useAction';

function ErrorLine({ error }: { error: string | undefined }) {
  return error ? (
    <p role="alert" className="form-error">
      {error}
    </p>
  ) : null;
}

export function CreateTeamForm() {
  const { busy, error, run } = useAction();
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const d = new FormData(e.currentTarget);
    const ref = String(d.get('project_ref') ?? '').trim();
    void run(() => teamApi.create({ name: String(d.get('name') ?? ''), project_ref: ref ? ref : null }));
  }
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <ErrorLine error={error} />
      <div className="field">
        <label htmlFor="team-name">Nazwa zespołu</label>
        <input id="team-name" name="name" type="text" required maxLength={120} />
      </div>
      <div className="field">
        <label htmlFor="team-project">Projekt (opcjonalnie)</label>
        <input id="team-project" name="project_ref" type="text" maxLength={120} />
      </div>
      <button type="submit" disabled={busy}>
        Utwórz zespół
      </button>
    </form>
  );
}

interface Candidate { id: string; name: string; kind: 'human' | 'agent' }

/** Wyszukiwarka osób po imieniu (combobox), zamiast wpisywania identyfikatora. */
export function MemberPicker({ teamId, onPick }: { teamId: string; onPick: (id: string) => void }) {
  const [all, setAll] = useState<Candidate[]>([]);
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [chosen, setChosen] = useState<Candidate | undefined>();
  useEffect(() => {
    let alive = true;
    apiFetch<{ contacts?: { id: string; kind: string; first_name: string | null; last_name: string | null }[] }>('/api/v1/address-book')
      .then((r) =>
        alive &&
        setAll(
          (r.contacts ?? [])
            .filter((c) => c.kind === 'human' || c.kind === 'agent')
            .map((c) => ({ id: c.id, kind: c.kind as 'human' | 'agent', name: [c.first_name, c.last_name].filter(Boolean).join(' ') || 'Bez nazwy' })),
        ),
      )
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  const hits = filterCandidates(all, q);
  const lid = `member-list-${teamId}`;
  const iid = `member-search-${teamId}`;
  return (
    <div className="member-picker">
      <label htmlFor={iid}>Dodaj osobę (wpisz imię)</label>
      <input
        id={iid}
        type="text"
        role="combobox"
        aria-expanded={open && hits.length > 0}
        aria-controls={lid}
        aria-autocomplete="list"
        autoComplete="off"
        value={chosen ? chosen.name : q}
        onChange={(e) => {
          setChosen(undefined);
          onPick('');
          setQ(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false);
        }}
      />
      {open && !chosen && hits.length > 0 ? (
        <ul id={lid} role="listbox" className="member-list">
          {hits.map((c) => (
            <li key={c.id} role="option" aria-selected="false">
              <button
                type="button"
                className="member-opt"
                onClick={() => {
                  setChosen(c);
                  setOpen(false);
                  onPick(c.id);
                }}
              >
                {c.kind === 'agent' ? <AgentAvatar id={c.id} name={c.name} size="sm" /> : <Avatar id={c.id} name={c.name} kind="human" size="sm" photoRef={null} />}
                <span>{c.name}</span> <small className="muted">{c.kind === 'agent' ? 'agent AI' : 'człowiek'}</small>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export function filterCandidates<T extends { name: string }>(all: readonly T[], q: string, max = 8): T[] {
  const n = q.trim().toLocaleLowerCase('pl-PL');
  return all.filter((c) => n === '' || c.name.toLocaleLowerCase('pl-PL').includes(n)).slice(0, max);
}

export function AddMemberForm({ teamId }: { teamId: string }) {
  const { busy, error, run } = useAction();
  const [personId, setPersonId] = useState('');
  const [noPick, setNoPick] = useState(false);
  function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!personId) {
      setNoPick(true);
      return;
    }
    setNoPick(false);
    const d = new FormData(e.currentTarget);
    void run(() => teamApi.addMember(teamId, { person_id: personId, role: d.get('role') === 'lead' ? 'lead' : 'member' }));
  }
  const rid = `member-role-${teamId}`;
  return (
    <form onSubmit={onSubmit} className="form" noValidate>
      <ErrorLine error={error} />
      {noPick ? <p role="alert" className="form-error">Wybierz osobę z listy podpowiedzi.</p> : null}
      <MemberPicker teamId={teamId} onPick={setPersonId} />
      <input type="hidden" name="person_id" value={personId} />
      <div className="field">
        <label htmlFor={rid}>Rola</label>
        <select id={rid} name="role" defaultValue="member">
          <option value="member">członek</option>
          <option value="lead">lider</option>
        </select>
      </div>
      <button type="submit" disabled={busy}>
        Dodaj członka
      </button>
    </form>
  );
}

export function RemoveMemberButton({ teamId, personId }: { teamId: string; personId: string }) {
  const { busy, error, run } = useAction();
  return (
    <>
      <button type="button" className="ui-btn" data-variant="ghost" disabled={busy} onClick={() => { if (typeof window === 'undefined' || window.confirm('Usunąć tego członka z zespołu?')) void run(() => teamApi.removeMember(teamId, personId)); }}>
        Usuń
      </button>
      <ErrorLine error={error} />
    </>
  );
}
