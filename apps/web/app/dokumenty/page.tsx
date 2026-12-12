import type { Metadata } from 'next';
import { requireSession } from '../../src/lib/session';
import { coreGet } from '../../src/lib/server-fetch';
import { DocumentList, KnowledgeResults } from '../../src/documents/DocumentViews';
import type { DocumentListed, KbHitView } from '../../src/documents/model';

export const metadata: Metadata = { title: 'Dokumenty i wiedza' };

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  await requireSession('viewer');
  const { q = '' } = await searchParams;
  const docs = await coreGet<{ documents?: DocumentListed[] }>('/api/v1/documents');
  const kb = q ? await coreGet<{ hits?: KbHitView[] }>(`/api/v1/kb/search?q=${encodeURIComponent(q)}`) : {};
  return (
    <>
      <DocumentList documents={docs.data?.documents ?? []} {...(docs.error ? { error: docs.error } : {})} />
      <KnowledgeResults query={q} hits={kb.data?.hits ?? []} {...(kb.error ? { error: kb.error } : {})} />
    </>
  );
}
