import type { Queryable } from '../safety/counter-store.js';
import { InMemoryFlowStore, PgFlowStore, type FlowStore } from '../w53-common/approval-flow.js';
import { insertRow, selectAll, selectOne, updateRow } from '../w53-common/pg-rows.js';
import type { FacilityRequest, Lease, RequestStatus } from './types.js';

export type RequestPatch = Partial<Pick<FacilityRequest, 'status' | 'closedBy' | 'closedAt'>>;

export interface FacilitiesStore {
  leases: FlowStore<Lease>;
  /** Idempotentnie po ref. */
  insertRequest(r: FacilityRequest): Promise<{ request: FacilityRequest; created: boolean }>;
  getRequest(id: string): Promise<FacilityRequest | undefined>;
  /** Atomowa zmiana statusu: undefined gdy aktualny status nie jest w `from`. */
  transitionRequest(id: string, from: readonly RequestStatus[], patch: RequestPatch): Promise<FacilityRequest | undefined>;
  listRequests(status?: RequestStatus): Promise<FacilityRequest[]>;
}

export class InMemoryFacilitiesStore implements FacilitiesStore {
  readonly leases = new InMemoryFlowStore<Lease>((a, b) => a.property === b.property && a.counterparty === b.counterparty && a.startDate === b.startDate);
  readonly requests = new Map<string, FacilityRequest>();
  async insertRequest(r: FacilityRequest): Promise<{ request: FacilityRequest; created: boolean }> {
    const dup = [...this.requests.values()].find((x) => x.ref === r.ref);
    if (dup) return { request: dup, created: false };
    this.requests.set(r.id, r);
    return { request: r, created: true };
  }
  async getRequest(id: string): Promise<FacilityRequest | undefined> {
    return this.requests.get(id);
  }
  async transitionRequest(id: string, from: readonly RequestStatus[], patch: RequestPatch): Promise<FacilityRequest | undefined> {
    const cur = this.requests.get(id);
    if (!cur || !from.includes(cur.status)) return undefined;
    const next = { ...cur, ...patch };
    this.requests.set(id, next);
    return next;
  }
  async listRequests(status?: RequestStatus): Promise<FacilityRequest[]> {
    return [...this.requests.values()].filter((r) => !status || r.status === status);
  }
}

export class PgFacilitiesStore implements FacilitiesStore {
  readonly leases: FlowStore<Lease>;
  constructor(private readonly db: Queryable) {
    this.leases = new PgFlowStore<Lease>(db, 'facility_leases', ['property', 'counterparty', 'startDate']);
  }
  async insertRequest(r: FacilityRequest): Promise<{ request: FacilityRequest; created: boolean }> {
    const row = await insertRow<FacilityRequest>(this.db, 'facility_requests', r);
    if (row) return { request: row, created: true };
    const ex = await selectOne<FacilityRequest>(this.db, 'SELECT * FROM facility_requests WHERE ref = $1', [r.ref]);
    return { request: ex ?? r, created: false };
  }
  getRequest(id: string): Promise<FacilityRequest | undefined> {
    return selectOne<FacilityRequest>(this.db, 'SELECT * FROM facility_requests WHERE id = $1', [id]);
  }
  transitionRequest(id: string, from: readonly RequestStatus[], patch: RequestPatch): Promise<FacilityRequest | undefined> {
    return updateRow<FacilityRequest>(this.db, 'facility_requests', id, patch, { column: 'status', values: from });
  }
  listRequests(status?: RequestStatus): Promise<FacilityRequest[]> {
    return status ? selectAll<FacilityRequest>(this.db, 'SELECT * FROM facility_requests WHERE status = $1 ORDER BY created_at', [status]) : selectAll<FacilityRequest>(this.db, 'SELECT * FROM facility_requests ORDER BY created_at');
  }
}
