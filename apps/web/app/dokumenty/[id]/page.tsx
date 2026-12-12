import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { coreGet } from '../../../src/lib/server-fetch';
import { DocumentDetail } from '../../../src/documents/DocumentViews';
import type { DocumentListed, DocumentVersionView, WorkflowStepView } from '../../../src/documents/model';

export const metadata: Metadata = { title: 'Dokument' };

export default async function DocumentPage({ params }: { params: Promise<{ id: string }> }) {
  await requireSession('viewer');
  const { id } = await params;
  const d = await coreGet<{ document?: DocumentListed; versions?: DocumentVersionView[]; steps?: WorkflowStepView[] }>(`/api/v1/documents/${encodeURIComponent(id)}`);
  return <DocumentDetail document={d.data?.document ?? null} versions={d.data?.versions ?? []} steps={d.data?.steps ?? []} />;
}
