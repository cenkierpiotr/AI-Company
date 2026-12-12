// Port do katalogu kontroli (modul controls). Adapter fake do testow; prawdziwy wpina integrator.

export interface ControlRefPort {
  /** undefined = nie ma takiej kontroli. */
  get(controlId: string): Promise<{ ownerId: string } | undefined>;
}

export class FakeControlRefPort implements ControlRefPort {
  readonly items = new Map<string, { ownerId: string }>();
  async get(controlId: string): Promise<{ ownerId: string } | undefined> {
    return this.items.get(controlId);
  }
}

export interface InternalAuditPorts {
  controls: ControlRefPort;
}
