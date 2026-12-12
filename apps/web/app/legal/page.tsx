import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { StateCard } from '../../src/ui/ModuleFrame';
import { legalSpec } from '../../src/legal/spec';

export const metadata: Metadata = { title: "Dział prawny" };

export default function Page() {
  return (
    <>
      <ModulePage spec={legalSpec} />
      <StateCard kind="empty" testId="legal-empty" role="status" text="Na razie brak umów do pokazania. Gdy agent przygotuje szkic, znajdziesz go w Skrzynce decyzji." />
    </>
  );
}
