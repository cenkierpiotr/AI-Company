import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { bhpEsgSpec } from '../../src/bhp-esg/spec';

export const metadata: Metadata = { title: "BHP i ESG" };

export default function Page() {
  return <ModulePage spec={bhpEsgSpec} />;
}
