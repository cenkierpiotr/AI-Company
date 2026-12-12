import type { Metadata } from 'next';
import { InboxBoard } from '../../src/inbox/InboxBoard';
import { requireSession } from '../../src/lib/session';

export const metadata: Metadata = { title: 'Skrzynka decyzji' };

export default async function InboxPage() {
  await requireSession('approver');
  return (
    <section>
      <h1>Skrzynka decyzji</h1>
      <InboxBoard />
    </section>
  );
}
