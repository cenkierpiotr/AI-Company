import { Badge } from '../../ui/components';
import { PersonChip, StateCard } from '../../ui/ModuleFrame';
import { ArchiveMailboxButton, AssignMemberForm, CreateMailboxForm, CreateQueueForm, UnassignMemberButton } from './OrgForms';

// OIC-T05/T06 w UI: skrzynki grupowe/funkcyjne i kolejki dzialowe. Osoby tylko po id (PII w pii_vault).

export interface MailboxView {
  id: string;
  code: string;
  name: string;
  kind: 'group' | 'functional';
  position_id: string | null;
  status: 'active' | 'archived';
  members: Array<{ person_id: string; kind: 'human' | 'agent'; access: 'read' | 'write' | 'manage' }>;
}

export interface QueueView {
  id: string;
  name: string;
  mailbox_id: string;
  archived: boolean;
  sla_minutes: Partial<Record<'low' | 'normal' | 'high' | 'urgent', number>>;
}

const MB_KIND_PL: Record<MailboxView['kind'], string> = { group: 'grupowa', functional: 'funkcyjna' };
const ACCESS_PL: Record<'read' | 'write' | 'manage', string> = { read: 'odczyt', write: 'zapis', manage: 'zarządzanie' };
const MEMBER_KIND_PL = { human: 'człowiek', agent: 'agent' } as const;
const dash = (n: number | undefined): string => (n === undefined ? '-' : String(n));

export interface MailboxesPanelProps {
  mailboxes: MailboxView[];
  error?: string;
  canEdit?: boolean;
}

export function MailboxesPanel({ mailboxes, error, canEdit = false }: MailboxesPanelProps) {
  return (
    <section className="card mf-page" id="skrzynki">
      <h2>Skrzynki grupowe i funkcyjne</h2>
      {error ? <StateCard kind="error" role="alert" testId="state-error-mb" text={error} /> : null}
      {!error && mailboxes.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty-mb" art="book" text="Brak skrzynek." /> : null}
      {mailboxes.map((m) => (
        <article key={m.id} id={`mb-${m.id}`} className="mf-subcard">
          <h3>
            {m.name} ({m.code})
          </h3>
          <p className="muted">
            Rodzaj: {MB_KIND_PL[m.kind]}, stan: {m.status === 'active' ? 'aktywna' : 'zarchiwizowana'}
            {m.position_id ? `, stanowisko: ${m.position_id}` : ''}
          </p>
          {m.members.length === 0 ? (
            <p className="muted">Skrzynka nie ma jeszcze członków.</p>
          ) : (
            <div className="mf-table-wrap">
            <table className="mf-table">
              <thead>
                <tr>
                  <th>Osoba (id)</th>
                  <th>Rodzaj</th>
                  <th>Dostęp</th>
                  {canEdit ? <th>Akcja</th> : null}
                </tr>
              </thead>
              <tbody>
                {m.members.map((p) => (
                  <tr key={p.person_id}>
                    <td data-label="Osoba (id)">
                      <PersonChip id={p.person_id} name={p.kind === 'human' ? `Osoba ${p.person_id.slice(0, 8)}` : null} kind={p.kind === 'agent' ? 'ai' : 'human'} />
                    </td>
                    <td data-label="Rodzaj">
                      <Badge>{MEMBER_KIND_PL[p.kind]}</Badge>
                    </td>
                    <td data-label="Dostęp">{ACCESS_PL[p.access]}</td>
                    {canEdit ? (
                      <td data-label="Akcja">
                        <UnassignMemberButton mailboxId={m.id} personId={p.person_id} />
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
            </div>
          )}
          {canEdit && m.status === 'active' ? (
            <>
              <AssignMemberForm mailboxId={m.id} />
              <ArchiveMailboxButton id={m.id} />
            </>
          ) : null}
        </article>
      ))}
      {canEdit ? <CreateMailboxForm /> : null}
    </section>
  );
}

export interface QueuesPanelProps {
  queues: QueueView[];
  mailboxes: MailboxView[];
  error?: string;
  canEdit?: boolean;
}

export function QueuesPanel({ queues, mailboxes, error, canEdit = false }: QueuesPanelProps) {
  const code = (id: string): string => mailboxes.find((m) => m.id === id)?.code ?? id;
  return (
    <section className="card mf-page" id="kolejki">
      <h2>Kolejki działowe</h2>
      {error ? <StateCard kind="error" role="alert" testId="state-error-q" text={error} /> : null}
      {!error && queues.length === 0 ? <StateCard kind="empty" role="status" testId="state-empty-q" art="book" text="Brak kolejek." /> : null}
      {queues.length > 0 ? (
        <div className="mf-table-wrap">
        <table className="mf-table">
          <thead>
            <tr>
              <th>Nazwa</th>
              <th>Skrzynka</th>
              <th>SLA niski</th>
              <th>SLA normalny</th>
              <th>SLA wysoki</th>
              <th>SLA pilny</th>
              <th>Stan</th>
            </tr>
          </thead>
          <tbody>
            {queues.map((q) => (
              <tr key={q.id}>
                <td data-label="Nazwa">{q.name}</td>
                <td data-label="Skrzynka">{code(q.mailbox_id)}</td>
                <td data-label="SLA niski">{dash(q.sla_minutes.low)}</td>
                <td data-label="SLA normalny">{dash(q.sla_minutes.normal)}</td>
                <td data-label="SLA wysoki">{dash(q.sla_minutes.high)}</td>
                <td data-label="SLA pilny">{dash(q.sla_minutes.urgent)}</td>
                <td data-label="Stan">{q.archived ? 'zarchiwizowana' : 'aktywna'}</td>
              </tr>
            ))}
          </tbody>
        </table>
        </div>
      ) : null}
      {canEdit ? <CreateQueueForm mailboxes={mailboxes.filter((m) => m.status === 'active')} /> : null}
    </section>
  );
}
