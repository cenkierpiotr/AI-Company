import type { Metadata } from 'next';
import { PageHeader } from '../../src/ui/ModuleFrame';
import { WhistleForm } from '../../src/components/WhistleForm';

export const metadata: Metadata = { title: 'Zgłoszenie nieprawidłowości' };

// Strona publiczna: celowo bez requireSession (kanał anonimowy, dyrektywa 2025/2670).
export default function ZgloszeniePage() {
  return (
    <section className="card mf-page">
      <PageHeader slug="zgloszenie" title="Zgłoszenie nieprawidłowości" description="Bezpieczny, anonimowy kanał dla osób zgłaszających." />
      <WhistleForm />
    </section>
  );
}
