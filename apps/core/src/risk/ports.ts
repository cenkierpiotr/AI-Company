// Porty do innych domen (DPIA, projekty, procesy). Adaptery fake do testow; prawdziwe wpina integrator.

export type DpiaState = 'pending' | 'approved';

export interface DpiaPort {
  /** undefined = nie ma takiej DPIA. */
  status(dpiaId: string): Promise<DpiaState | undefined>;
}
export interface ProjectPort {
  exists(projectId: string): Promise<boolean>;
}
export interface ProcessPort {
  exists(processId: string): Promise<boolean>;
}

export class FakeDpiaPort implements DpiaPort {
  readonly items = new Map<string, DpiaState>();
  async status(dpiaId: string): Promise<DpiaState | undefined> {
    return this.items.get(dpiaId);
  }
}
export class FakeProjectPort implements ProjectPort {
  readonly ids = new Set<string>();
  async exists(projectId: string): Promise<boolean> {
    return this.ids.has(projectId);
  }
}
export class FakeProcessPort implements ProcessPort {
  readonly ids = new Set<string>();
  async exists(processId: string): Promise<boolean> {
    return this.ids.has(processId);
  }
}

export interface RiskPorts {
  dpia: DpiaPort;
  project: ProjectPort;
  process: ProcessPort;
}
