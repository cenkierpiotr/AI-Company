import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { riskSpec } from '../../src/risk/spec';

export const metadata: Metadata = { title: "Rejestr ryzyka" };

export default function Page() {
  return <ModulePage spec={riskSpec} />;
}
