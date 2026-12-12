// Porty do innych domen. Adapter fake do testow; prawdziwy (rejestr ryzyk) wpina integrator.

export interface RiskRefPort {
  exists(riskId: string): Promise<boolean>;
  /** Identyfikatory otwartych (niezamknietych) ryzyk. */
  listOpen(): Promise<string[]>;
}

export class FakeRiskRefPort implements RiskRefPort {
  readonly open = new Set<string>();
  readonly closed = new Set<string>();
  async exists(riskId: string): Promise<boolean> {
    return this.open.has(riskId) || this.closed.has(riskId);
  }
  async listOpen(): Promise<string[]> {
    return [...this.open];
  }
}

export interface ControlsPorts {
  risks: RiskRefPort;
}
