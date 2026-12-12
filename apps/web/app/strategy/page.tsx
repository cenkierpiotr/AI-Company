import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { strategySpec } from '../../src/strategy/spec';

export const metadata: Metadata = { title: "Strategia i OKR" };

export default function Page() {
  return <ModulePage spec={strategySpec} />;
}
