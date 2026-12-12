import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { groupSpec } from '../../src/group/spec';

export const metadata: Metadata = { title: "Grupa kapitałowa" };

export default function Page() {
  return <ModulePage spec={groupSpec} />;
}
