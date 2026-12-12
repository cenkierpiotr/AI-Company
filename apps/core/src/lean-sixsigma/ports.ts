// Porty modulu lean-sixsigma. Adapter docelowy (kb) dostarcza integrator; tu kontrakt i fake.

export interface ResultsDraft {
  projectId: string;
  title: string;
  summary: string;
}

/** Publikacja wynikow zamknietego projektu do kb. Idempotentna po projectId: ten sam projekt zwraca ten sam kbRef. */
export interface KbPort {
  publishResults(r: ResultsDraft): Promise<{ kbRef: string }>;
}

export class FakeKb implements KbPort {
  readonly published = new Map<string, ResultsDraft & { kbRef: string }>();
  private n = 0;
  async publishResults(r: ResultsDraft): Promise<{ kbRef: string }> {
    const ex = this.published.get(r.projectId);
    if (ex) return { kbRef: ex.kbRef };
    this.n += 1;
    const kbRef = `00000000-0000-4000-8000-${String(950000 + this.n).padStart(12, '0')}`;
    this.published.set(r.projectId, { ...r, kbRef });
    return { kbRef };
  }
}
