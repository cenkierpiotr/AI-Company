import type { DepartmentCode, HolderKind, RaciRoleCode } from './types.js';

/** Port zasilania modulu `org` (stanowiska, procesy, RACI). Idempotentny: zwraca true tylko gdy utworzono nowy wpis. */
export interface OrgSeedPort {
  upsertPosition(p: { code: string; title: string; kind: HolderKind; department: DepartmentCode }): Promise<boolean>;
  upsertProcess(p: { code: string; name: string; department: DepartmentCode }): Promise<boolean>;
  upsertRaci(r: { process: string; positionCode: string; role: RaciRoleCode }): Promise<boolean>;
}

/** Adapter fake do testow i trybu bez org. */
export class FakeOrgSeedPort implements OrgSeedPort {
  readonly positions = new Map<string, { code: string; title: string; kind: HolderKind; department: DepartmentCode }>();
  readonly processes = new Map<string, { code: string; name: string; department: DepartmentCode }>();
  readonly raci = new Set<string>();
  async upsertPosition(p: { code: string; title: string; kind: HolderKind; department: DepartmentCode }): Promise<boolean> {
    if (this.positions.has(p.code)) return false;
    this.positions.set(p.code, p);
    return true;
  }
  async upsertProcess(p: { code: string; name: string; department: DepartmentCode }): Promise<boolean> {
    if (this.processes.has(p.code)) return false;
    this.processes.set(p.code, p);
    return true;
  }
  async upsertRaci(r: { process: string; positionCode: string; role: RaciRoleCode }): Promise<boolean> {
    const k = `${r.process}|${r.positionCode}|${r.role}`;
    if (this.raci.has(k)) return false;
    this.raci.add(k);
    return true;
  }
}
