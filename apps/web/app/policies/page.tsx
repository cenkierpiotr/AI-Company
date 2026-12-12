import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { policiesSpec } from '../../src/policies/spec';

export const metadata: Metadata = { title: "Polityki firmowe" };

export default function Page() {
  return <ModulePage spec={policiesSpec} />;
}
