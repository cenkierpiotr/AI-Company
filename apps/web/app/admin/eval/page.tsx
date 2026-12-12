import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { coreGet } from '../../../src/lib/server-fetch';
import { CorrectionsPanel, PromptGatePanel } from '../../../src/eval/EvalPanels';
import type { CorrectionView, PromptChangeView } from '../../../src/eval/model';

export const metadata: Metadata = { title: 'Korekty i prompty' };

export default async function EvalPage() {
  await requireSession('compliance');
  const c = await coreGet<{ corrections?: CorrectionView[] }>('/api/v1/eval/corrections');
  const p = await coreGet<{ changes?: PromptChangeView[] }>('/api/v1/prompt-changes');
  return (
    <>
      <CorrectionsPanel corrections={c.data?.corrections ?? []} {...(c.error ? { error: c.error } : {})} />
      <PromptGatePanel changes={p.data?.changes ?? []} {...(p.error ? { error: p.error } : {})} />
    </>
  );
}
