import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { itsmSpec } from '../../src/itsm/spec';

export const metadata: Metadata = { title: "ITSM: usługi IT" };

export default function Page() {
  return <ModulePage spec={itsmSpec} />;
}
