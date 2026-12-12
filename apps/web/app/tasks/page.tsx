import type { Metadata } from 'next';
import { PageHeader } from '../../src/ui/ModuleFrame';
import { requireSession } from '../../src/lib/session';
import { TaskList } from '../../src/stepper/TaskList';

export const metadata: Metadata = { title: 'Zadania' };

export default async function TasksPage() {
  await requireSession('viewer');
  return (
    <section className="mf-page">
      <PageHeader slug="tasks" title="Zadania" description="Wybierz zadanie z listy, aby zobaczyć postęp pracy agenta." />
      <div className="ui-card">
        <TaskList />
      </div>
    </section>
  );
}
