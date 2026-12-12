import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { authoritiesSpec } from '../../src/authorities/spec';

export const metadata: Metadata = { title: "Urzędy i terminy" };

export default function Page() {
  return <ModulePage spec={authoritiesSpec} />;
}
