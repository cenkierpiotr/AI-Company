import { EmptyState } from '../src/ui/components';

export default function NotFound() {
  return (
    <section className="ui-page">
      <h1>Nie znaleziono strony</h1>
      <EmptyState kind="search" text="Tej strony nie ma albo została przeniesiona. Wróć na pulpit i wybierz coś z menu." action={{ href: '/', label: 'Wróć na pulpit' }} />
    </section>
  );
}
