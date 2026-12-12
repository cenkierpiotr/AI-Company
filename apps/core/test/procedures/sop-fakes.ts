import { ProcedureStepSchema, type ProcedureStep } from '@acos/contracts';
import type { ProcedureVersionWriter, ProposalDraft, SopProposal, SopProposalStore } from '../../src/procedures/improvement.js';
import type { ProcedureDirectory } from '../../src/procedures/raci-validator.js';

export const H1 = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000001';
export const AG = 'bbbbbbbb-bbbb-4bbb-8bbb-000000000003';
export const PROC = 'cccccccc-cccc-4ccc-8ccc-000000000001';
export const V1 = 'dddddddd-dddd-4ddd-8ddd-000000000001';
export const ev = (n: number) => `eeeeeeee-eeee-4eee-8eee-${String(n).padStart(12, '0')}`;

export const dir: ProcedureDirectory = { kindOf: (id) => (id === H1 ? 'human' : id === AG ? 'agent' : null) };
export const goodSteps = (): ProcedureStep[] => [ProcedureStepSchema.parse({ no: 1, action: 'x', raci: { responsible: [AG], accountable: H1 } })];

export class MemStore implements SopProposalStore {
  rows = new Map<string, SopProposal>();
  async insert(d: ProposalDraft): Promise<SopProposal> {
    const p: SopProposal = { ...d, id: `p${this.rows.size + 1}`, status: 'draft', decidedByPersonId: null };
    this.rows.set(p.id, p);
    return p;
  }
  async get(id: string) {
    return this.rows.get(id) ?? null;
  }
  async decide(id: string, status: 'accepted' | 'rejected', personId: string) {
    const p = this.rows.get(id);
    if (!p || p.status !== 'draft') return false;
    this.rows.set(id, { ...p, status, decidedByPersonId: personId });
    return true;
  }
}

export class MemWriter implements ProcedureVersionWriter {
  created: unknown[] = [];
  constructor(public current: string | null = V1) {}
  async currentVersionId() {
    return this.current;
  }
  async createVersion(i: Parameters<ProcedureVersionWriter['createVersion']>[0]) {
    this.created.push(i);
    return { versionId: 'v2' };
  }
}
