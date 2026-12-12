import { Skeleton } from '../src/ui/components';

export default function Loading() {
  return (
    <section className="ui-page" aria-busy="true" aria-label="Wczytywanie">
      <Skeleton />
    </section>
  );
}
