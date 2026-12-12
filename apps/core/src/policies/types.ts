import { intentSubject } from '@acos/contracts';
// W51 Task 7: typy modulu polityk i procedur: dokumenty, wersje, potwierdzenia zapoznania pracownikow.

export const DOC_KINDS = ['policy', 'procedure'] as const;
export type DocKind = (typeof DOC_KINDS)[number];

export interface PolicyDoc {
  id: string;
  code: string;
  kind: DocKind;
  title: string;
  ownerRef: string;
  status: 'active' | 'retired';
  createdAt: string;
}

export interface PolicyVersion {
  id: string;
  documentId: string;
  version: number;
  contentRef: string;
  status: 'draft' | 'proposed' | 'published' | 'superseded';
  publishedBy: string | null;
  publishedAt: string | null;
  createdAt: string;
}

export interface Acknowledgement {
  id: string;
  versionId: string;
  employeeRef: string;
  acknowledgedOn: string;
  createdAt: string;
}

/** Port: lista aktywnych pracownikow (adapter HR). Domyslnie fake. */
export interface EmployeeRoster {
  activeEmployees(): Promise<string[]>;
}

export class FakeEmployeeRoster implements EmployeeRoster {
  constructor(public employees: string[] = []) {}
  async activeEmployees(): Promise<string[]> {
    return [...this.employees];
  }
}

/** Intencja opublikowania wersji polityki (zawsze decyzja czlowieka). */
export const POLICIES_PUBLISH_INTENT = intentSubject('policies', 'publish');
export const POLICIES_AGENT_ID = '00000000-0000-4000-8000-000000514001';
