import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { SmallTeamWizard } from '../../../src/ui/SmallTeamWizard';

export const metadata: Metadata = { title: 'Kogo Ci brakuje' };

export default async function Page() {
  await requireSession('viewer');
  return (
    <section className="ui-page">
      <SmallTeamWizard />
    </section>
  );
}
