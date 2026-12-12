import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { boardSpec } from '../../src/board/spec';

export const metadata: Metadata = { title: "Zarząd i rada" };

export default function Page() {
  return <ModulePage spec={boardSpec} />;
}
