import type { ProjectDirectory, ProjectRef } from '../table-kit/table.js';
import type { ProjectsService } from './service.js';

/** Prawdziwy adapter katalogu projektow dla pmo/agile (zamiast FakeProjectDirectory); tylko odczyt. */
export class ProjectsDirectoryAdapter implements ProjectDirectory {
  constructor(private readonly svc: Pick<ProjectsService, 'getProject'>) {}
  async get(id: string): Promise<ProjectRef | undefined> {
    const p = await this.svc.getProject(id);
    return p ? { id: p.id, title: p.name } : undefined;
  }
}
