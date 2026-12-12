// Porty modulu AGILE. Powiadomienia wysyla adapter integratora; tu kontrakt i fake.

export interface SprintNotice {
  sprintId: string;
  projectId: string;
  name: string;
  event: 'started' | 'closed';
}

/** Powiadomienie zespolu o zmianie stanu sprintu. Idempotentne po (sprintId, event). */
export interface NotifyPort {
  sprintChanged(n: SprintNotice): Promise<void>;
}

export class FakeNotify implements NotifyPort {
  readonly sent = new Map<string, SprintNotice>();
  async sprintChanged(n: SprintNotice): Promise<void> {
    this.sent.set(`${n.sprintId}:${n.event}`, n);
  }
}
