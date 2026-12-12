import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { CustomRoleForm } from '../../../src/ui/CustomRoleForm';

export const metadata: Metadata = { title: 'Zatrudnij własną rolę' };

export default async function Page() {
  await requireSession('approver');
  return (
    <section className="ui-page">
      <CustomRoleForm />
    </section>
  );
}
