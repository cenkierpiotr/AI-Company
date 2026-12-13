import { ERP_READ_PAGE_SIZE, type ErpBalance, type ErpContractor, type ErpPage, type ErpProduct, type ErpReadPort } from './types.js';
import type { Skipped } from './common.js';

/** Atrapa portu odczytu: dane w pamieci, ta sama paginacja co klienci. */
export class FakeErpReader implements ErpReadPort {
  readonly name = 'fake';
  constructor(private readonly data: { contractors?: ErpContractor[]; products?: ErpProduct[]; balances?: ErpBalance[] } = {}) {}
  private slice<T>(all: T[], page: number): ErpPage<T> {
    const start = (page - 1) * ERP_READ_PAGE_SIZE;
    const items = all.slice(start, start + ERP_READ_PAGE_SIZE);
    return { items, nextPage: start + ERP_READ_PAGE_SIZE < all.length ? page + 1 : null };
  }
  contractors(page: number): Promise<ErpPage<ErpContractor>> { return Promise.resolve(this.slice(this.data.contractors ?? [], page)); }
  products(page: number): Promise<ErpPage<ErpProduct>> { return Promise.resolve(this.slice(this.data.products ?? [], page)); }
  balances(): Promise<ErpBalance[]> { return Promise.resolve(this.data.balances ?? []); }
  drainSkipped(): Skipped[] { return []; }
}
