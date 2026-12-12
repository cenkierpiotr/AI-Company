import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { qmsSpec } from '../../src/qms/spec';

export const metadata: Metadata = { title: "QMS: zarządzanie jakością" };

export default function Page() {
  return <ModulePage spec={qmsSpec} />;
}
