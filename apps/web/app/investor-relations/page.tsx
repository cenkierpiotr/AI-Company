import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { investorRelationsSpec } from '../../src/investor-relations/spec';

export const metadata: Metadata = { title: "Relacje inwestorskie" };

export default function Page() {
  return <ModulePage spec={investorRelationsSpec} />;
}
