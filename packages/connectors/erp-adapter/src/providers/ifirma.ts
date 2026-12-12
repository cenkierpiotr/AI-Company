import { createHmac } from 'node:crypto';
import type { ErpAdapter } from '../adapter.js';
import type { GoodsReceipt, PurchaseOrder } from '../types.js';
import { ErpAdapterError, type FetchLike } from '../http.js';

// iFirma API (api.ifirma.pl): host https://www.ifirma.pl/iapi, naglowek `Authentication: IAPIS user=<login>, hmac-sha1=<hex>`,
// hmac(klucz, url_bez_query + login + nazwaKlucza + tresc_zadania); nazwaKlucza: abonent | faktura | rachunek | wydatek.
// Limity: 100 zapytan/min i 15000/dobe. Odpowiedz: { response: { Kod: 0, Informacja, Wynik } }.
// Dokumentacja udostepnia WYLACZNIE wprowadzanie wydatkow (POST /iapi/zakuptowaruvat.json, /iapi/kosztdzialalnoscivat.json) oraz
// liste dokumentow SPRZEDAZY (GET /iapi/faktury.json?dataOd=&dataDo=&strona=&iloscNaStronie=, klucz `faktura`).
// Ponowna weryfikacja 2026-12-02 (wp-json strony api.ifirma.pl): dokumentacja wydatkow opisuje tylko POST (zakuptowaruvat, kosztdzialalnoscivat,
// kosztdzialalnosci, oplatatelefon); zadnej listy wydatkow. Odczyt listy wydatkow (PO) nie istnieje w publicznym API, wiec listPurchaseOrders zwraca blad, a nie wymyslona sciezke.
// iFirma nie ma PZ: listGoodsReceipts zwraca [].
// NIEZWERYFIKOWANE: klucz HMAC jako bajty z hex (opis w dokumentacji jest niejednoznaczny), wielkosc liter hex podpisu.
export interface IfirmaOptions { user: string; expenseKeyHex: string; fetch: FetchLike }

/** Naglowek Authentication zgodny z dokumentacja iFirma (klucz symetryczny); `url` bez parametrow zapytania. */
export function ifirmaAuthHeader(args: { user: string; keyName: 'abonent' | 'faktura' | 'rachunek' | 'wydatek'; keyHex: string; url: string; body?: string }): string {
  const base = args.url.split('?')[0] as string;
  const sig = createHmac('sha1', Buffer.from(args.keyHex, 'hex')).update(base + args.user + args.keyName + (args.body ?? '')).digest('hex');
  return `IAPIS user=${args.user}, hmac-sha1=${sig}`;
}

export class IfirmaAdapter implements ErpAdapter {
  readonly name = 'ifirma';
  constructor(private readonly o: IfirmaOptions) {
    if (!/^([0-9a-fA-F]{2})+$/.test(o.expenseKeyHex)) throw new ErpAdapterError('klucz iFirma musi byc w postaci hex');
  }

  listPurchaseOrders(): Promise<PurchaseOrder[]> {
    return Promise.reject(new ErpAdapterError('iFirma API nie udostepnia odczytu listy wydatkow (tylko dodawanie); zamowienia zakupu niedostepne'));
  }

  listGoodsReceipts(): Promise<GoodsReceipt[]> {
    return Promise.resolve([]);
  }
}
