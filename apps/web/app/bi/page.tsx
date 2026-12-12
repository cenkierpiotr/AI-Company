import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { biSpec } from '../../src/bi/spec';

export const metadata: Metadata = { title: "Business Intelligence" };

export default function Page() {
  return <ModulePage spec={biSpec} />;
}
