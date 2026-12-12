import type { Metadata } from 'next';
import { ModulePage } from '../../src/module-ui/page';
import { internalAuditSpec } from '../../src/internal-audit/spec';

export const metadata: Metadata = { title: "Audyt wewnętrzny" };

export default function Page() {
  return <ModulePage spec={internalAuditSpec} />;
}
