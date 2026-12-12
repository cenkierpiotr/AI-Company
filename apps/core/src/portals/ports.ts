import type { PortalKind } from './types.js';

// Port portali jest WYLACZNIE do odczytu: migawka statusow widoczna dla danego podmiotu. Nie ma portu wysylki ani publikacji.

export interface PortalSnapshotItem {
  ref: string;
  status: string;
}

export interface PortalReadPort {
  snapshot(req: { kind: PortalKind; subjectRef: string }): Promise<{ items: PortalSnapshotItem[] }>;
}

/** Fake: dane per `${kind}|${subjectRef}`; brak danych = pusta migawka. */
export class FakePortalReadPort implements PortalReadPort {
  readonly data = new Map<string, PortalSnapshotItem[]>();
  set(kind: PortalKind, subjectRef: string, items: PortalSnapshotItem[]): void {
    this.data.set(`${kind}|${subjectRef}`, items);
  }
  async snapshot(req: { kind: PortalKind; subjectRef: string }): Promise<{ items: PortalSnapshotItem[] }> {
    return { items: [...(this.data.get(`${req.kind}|${req.subjectRef}`) ?? [])] };
  }
}
