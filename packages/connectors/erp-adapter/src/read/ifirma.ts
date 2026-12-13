import { ErpAdapterError } from '../http.js';
import type { Skipped } from './common.js';
import type { ErpBalance, ErpContractor, ErpPage, ErpProduct, ErpReadPort } from './types.js';

// iFirma: publiczna dokumentacja API (api.ifirma.pl, odczyt 2026-12-12; zob. tez providers/ifirma.ts) opisuje wprowadzanie wydatkow oraz liste
// faktur SPRZEDAZY (GET /iapi/faktury.json), ale nie udostepnia listy kontrahentow ani towarow, a pola salda na liscie faktur nie sa
// potwierdzone. Zamiast wymyslac sciezki, czytnik zwraca jawny blad ERP_READ_UNSUPPORTED.
export const IFIRMA_READ_API_VERSION = 'ifirma-iapi (odczyt niedostepny w publicznej dokumentacji, 2026-12-12)';

export class IfirmaReader implements ErpReadPort {
  readonly name = 'ifirma';
  private unsupported(what: string): Promise<never> {
    return Promise.reject(new ErpAdapterError(`ERP_READ_UNSUPPORTED: iFirma API nie udostepnia odczytu: ${what}`));
  }
  contractors(): Promise<ErpPage<ErpContractor>> { return this.unsupported('kontrahenci'); }
  products(): Promise<ErpPage<ErpProduct>> { return this.unsupported('towary'); }
  balances(): Promise<ErpBalance[]> { return this.unsupported('salda'); }
  drainSkipped(): Skipped[] { return []; }
}
