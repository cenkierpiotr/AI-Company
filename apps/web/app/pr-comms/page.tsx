import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { prCommsSpec } from '../../src/pr-comms/spec';

export const metadata: Metadata = { title: "PR i komunikacja" };

export default function Page() {
  return <ModulePage spec={prCommsSpec} />;
}
