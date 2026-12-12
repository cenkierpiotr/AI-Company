'use client';

import { useEffect, useState } from 'react';
import { apiFetch } from '../api/client';
import { PersonChip, StateCard } from '../ui/ModuleFrame';
import { enumLabel, intentLabel } from '../ui/labels';
import { TaskOpenForm } from './TaskOpenForm';

export interface TaskItem {
  id: string;
  agent_id: string | null;
  type: string;
  state: string;
  available_at: string;
}

/** Lista zadań (UX-20): wybór z listy zamiast wpisywania identyfikatora; UUID tylko w polu "Wklej link". */
export function TaskListView({ items, error, loading }: { items: TaskItem[]; error?: string | undefined; loading?: boolean }) {
  return (
    <div className="tk" data-testid="task-list">
      {loading ? <StateCard kind="loading" testId="tasks-loading" role="status" text="Wczytuję zadania." /> : null}
      {error ? <StateCard kind="error" testId="tasks-error" role="alert" text={error} /> : null}
      {!loading && !error && items.length === 0 ? <StateCard kind="empty" testId="tasks-empty" role="status" text="Nie ma jeszcze zadań. Pojawią się, gdy agenci zaczną pracę." /> : null}
      {items.length > 0 ? (
        <ul className="tk-list">
          {items.map((t) => (
            <li key={t.id} className="tk-item">
              {t.agent_id ? <PersonChip id={t.agent_id} /> : null}
              <span className="tk-t">
                <strong>{intentLabel(t.type)}</strong>
                <span className="muted">{enumLabel(t.state)}</span>
              </span>
              <a className="ui-btn" data-variant="ghost" href={`/tasks/${t.id}/stepper`}>Pokaż postęp</a>
            </li>
          ))}
        </ul>
      ) : null}
      <details className="tk-adv">
        <summary>Zaawansowane: wklej link lub identyfikator</summary>
        <TaskOpenForm />
      </details>
    </div>
  );
}

export function TaskList() {
  const [items, setItems] = useState<TaskItem[]>([]);
  const [error, setError] = useState<string | undefined>();
  const [loading, setLoading] = useState(true);
  useEffect(() => {
    apiFetch<{ items: TaskItem[] }>('/api/v1/tasks?limit=20')
      .then((r) => setItems(r.items))
      .catch(() => setError('Nie udało się wczytać zadań. Odśwież stronę.'))
      .finally(() => setLoading(false));
  }, []);
  return <TaskListView items={items} error={error} loading={loading} />;
}
