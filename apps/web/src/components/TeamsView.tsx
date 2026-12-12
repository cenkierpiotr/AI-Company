import { Badge } from '../ui/components';
import { PageHeader, PersonChip, StateCard } from '../ui/ModuleFrame';
import { AddMemberForm, CreateTeamForm, RemoveMemberButton } from './TeamAdminForms';

// M2-T06: widok zespolow. Osoby wylacznie po id (PII jest w pii_vault); uprawnienia to przeciecie czlonkow.

export interface TeamMemberView {
  person_id: string;
  kind: 'human' | 'agent';
  role: 'lead' | 'member';
}

export interface TeamView {
  id: string;
  name: string;
  project_ref: string | null;
  members: TeamMemberView[];
  effective_permissions: string[] | null;
}

export interface TeamsViewProps {
  teams: TeamView[];
  error?: string;
  /** Formularze zapisu (tylko rola admin; core i tak wymusza). */
  canEdit?: boolean;
  /** Imiona osób wg id (z książki adresowej); brak = skrócona etykieta. */
  names?: Record<string, string>;
}

const ROLE_PL: Record<TeamMemberView['role'], string> = { lead: 'lider', member: 'członek' };
const KIND_PL: Record<TeamMemberView['kind'], string> = { human: 'człowiek', agent: 'agent' };

export function TeamsView({ teams, error, canEdit = false, names = {} }: TeamsViewProps) {
  return (
    <section className="card mf-page">
      <PageHeader slug="zespoly" title="Zespoły" description="Ludzie i agenci AI pracujący razem nad projektami." />
      {error ? <StateCard kind="error" role="alert" testId="state-error" text={error} /> : null}
      {!error && teams.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty" art="people" text="Brak zespołów." /> : null}
      {canEdit ? <CreateTeamForm /> : null}
      {teams.map((t) => (
        <article key={t.id} id={t.id} className="mf-subcard">
          <h2>{t.name}</h2>
          {t.project_ref ? <p className="muted">Projekt: {t.project_ref}</p> : null}
          {t.members.length === 0 ? (
            <p className="muted">Zespół nie ma jeszcze członków.</p>
          ) : (
            <ul className="team-cards">
              {t.members.map((m) => (
                <li key={m.person_id} className="team-card ui-card">
                  <PersonChip id={m.person_id} name={names[m.person_id] ?? (m.kind === 'agent' ? null : 'Członek zespołu')} kind={m.kind === 'agent' ? 'ai' : 'human'} size="md" />
                  <div className="team-card-meta">
                    <Badge>{KIND_PL[m.kind]}</Badge> <span className="muted">{ROLE_PL[m.role]}</span>
                  </div>
                  {canEdit ? <RemoveMemberButton teamId={t.id} personId={m.person_id} /> : null}
                </li>
              ))}
            </ul>
          )}
          {canEdit ? <AddMemberForm teamId={t.id} /> : null}
          <p className="mf-perm">
            Uprawnienia zespołu (część wspólna członków):{' '}
            {t.effective_permissions === null
              ? 'nie obliczono'
              : t.effective_permissions.length === 0
                ? 'brak wspólnych uprawnień'
                : t.effective_permissions.join(', ')}
          </p>
        </article>
      ))}
    </section>
  );
}
