# ADR-0038: ERP odczyt (kontrahenci, towary, salda)

- Status: zaproponowany
- Data: 2026-12-12
- Plan: (dokument roboczy, poza tym repozytorium) (K10), dokument konektora: `docs/connectors/erp-read.md`

## Kontekst
Istniejący `erp-adapter` czyta tylko zamówienia zakupu i przyjęcia PZ. Procesy order-to-cash, collections i accounting-close potrzebują kontrahentów, towarów i sald należności.

## Decyzja
Osobny port `ErpReadPort { contractors(page); products(page); balances(asOf) }` w `src/read/`, jeden plik na dostawcę (Fakturownia, wFirma, inFakt, iFirma), bez zmian w `providers/*.ts` ani w `ErpAdapter`. Tryb wyłącznie `read`, flaga `ACOS_ERP_READ_ENABLED`. Dane z ERP oznaczone `taint: 'untrusted'`, NIP jako skrót. Salda liczone z faktur sprzedaży (brutto minus zapłacone), bo żadne z udokumentowanych API nie daje gotowego salda kontrahenta.

## Alternatywy
- Rozszerzenie `ErpAdapter` o nowe metody: odrzucone, łamie istniejące testy i fałszywe adaptery.
- Salda z kont księgowych: brak publicznych endpointów u dostawców.
- iFirma: odczyt kontrahentów i towarów nie jest udokumentowany, więc zwracamy jawny błąd zamiast zgadywać ścieżki.

## Ryzyka
- Nazwy pól inFakt oraz wFirma (goods, invoices) niezweryfikowane (dokumentacja za captcha lub niepełna); poprawka po teście na realnym koncie.
- Salda z listy faktur zależą od poprawności pól `paid`/`alreadypaid`/`paid_price` i mogą różnić się od sald księgowych.
- Brak testu na żywo: status "zbudowany wg dokumentacji, niezweryfikowany na żywo".
