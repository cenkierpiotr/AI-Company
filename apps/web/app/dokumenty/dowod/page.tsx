import type { Metadata } from 'next';
import { requireSession } from '../../../src/lib/session';
import { EvidencePreview } from '../../../src/features/evidence/EvidencePreview';

export const metadata: Metadata = { title: 'Dowód pola z dokumentu' };

export default async function EvidencePage() {
  await requireSession('viewer');
  return (
    <section className="ui-page">
      <h1>Skąd wzięło się to pole</h1>
      <p className="muted">Zobacz, w którym miejscu dokumentu agent odczytał każdą wartość. Poniżej przykładowy dokument pokazowy.</p>
      <EvidencePreview />
    </section>
  );
}
