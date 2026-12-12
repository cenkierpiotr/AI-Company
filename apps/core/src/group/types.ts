import { intentSubject } from '@acos/contracts';
import type { FlowItem } from '../w53-common/approval-flow.js';
// W53 Task 7: grupa kapitalowa. Rozliczenia wewnatrzgrupowe to wylacznie szkice (intent.group.settle); bez kwot w modelu.

export type EntityStatus = 'active' | 'dormant';

export interface GroupEntity {
  id: string;
  /** Kod spolki: A-Z, 0-9, myslnik (2-20 znakow). */
  code: string;
  name: string;
  parentId: string | null;
  /** Udzial jednostki nadrzednej w procentach (0-100). */
  ownershipPct: number;
  status: EntityStatus;
  createdAt: string;
}

export interface Settlement extends FlowItem {
  fromCode: string;
  toCode: string;
  docRef: string;
  description: string;
}

export interface EntityNode {
  entity: GroupEntity;
  children: EntityNode[];
}

export const GROUP_SETTLE_INTENT = intentSubject('group', 'settle');
export const GROUP_AGENT_ID = '00000000-0000-4000-8000-000000005305';
export const ENTITY_CODE_RE = /^[A-Z0-9-]{2,20}$/;
