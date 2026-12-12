import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { ismsSpec } from '../../src/isms/spec';

export const metadata: Metadata = { title: "ISMS: bezpieczeństwo informacji" };

export default function Page() {
  return <ModulePage spec={ismsSpec} />;
}
