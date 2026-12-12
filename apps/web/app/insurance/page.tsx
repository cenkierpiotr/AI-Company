import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { insuranceSpec } from '../../src/insurance/spec';

export const metadata: Metadata = { title: "Ubezpieczenia" };

export default function Page() {
  return <ModulePage spec={insuranceSpec} />;
}
