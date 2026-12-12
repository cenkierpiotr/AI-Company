import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { controlsSpec } from '../../src/controls/spec';

export const metadata: Metadata = { title: "Kontrole wewnętrzne" };

export default function Page() {
  return <ModulePage spec={controlsSpec} />;
}
