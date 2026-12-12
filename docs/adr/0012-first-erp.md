# ADR-0012: pierwszy ERP dla importu PO i dokumentów przyjęcia

- Status: zaakceptowany (decyzja właściciela D-02, 2026-12-02): wybór ERP w konfiguracji zamiast jednego ERP
- Data: 2026-12-01

## Kontekst

Trzystronne dopasowanie (M3-T05) potrzebuje zamówień zakupu (PO) i dokumentów przyjęcia. Dane pochodzą z plików (CSV, XLSX) albo z ERP. W ERP dokumentowi przyjęcia zewnętrznego odpowiada PZ (WZ to wydanie), a model danych nazywa go `goods_receipt`.

## Decyzja

1. Interfejs `ErpAdapter` (`packages/connectors/erp-adapter`) jest wąski i tylko do odczytu: `listPurchaseOrders(since)` i `listGoodsReceipts(since)`. Metody zapisu nie istnieją w typie, a `assertReadOnlyAdapter` odrzuca adapter z taką metodą.
2. Zamiast jednego ERP jest rejestr adapterów (`registry.ts`): `fake`, `fakturownia`, `wfirma`, `infakt`, `ifirma`. Wybór przez `ERP_PROVIDER` (env) lub `instance_settings` (konfiguracja bez sekretów: subdomena Fakturowni, `companyId` wFirmy, login iFirmy), domyślnie `fake`. Wszystkie adaptery są REST, tylko do odczytu, `https` wymuszone, host z allowlisty (`fakturownia.pl`, `wfirma.pl`, `infakt.pl`, `ifirma.pl`), bez portu i IP.
3. Zakres danych: Fakturownia daje PO (faktury kosztowe) i PZ (`/warehouse_documents.json?kind=pz`). wFirma daje wydatki i dokumenty magazynowe. inFakt i iFirma nie mają PZ, więc `listGoodsReceipts` zwraca pustą listę, a PO pochodzi z kosztów/wydatków. Publiczne API tych systemów nie ma osobnego obiektu zamówienia zakupu, więc numer faktury kosztowej pełni rolę `poNumber`.
   Weryfikacja: zweryfikowano tylko autoryzację i listy faktur Fakturowni oraz nagłówki wFirmy i iFirmy (dokumentacja publiczna 2026-12-02). Dokładne pola odpowiedzi wFirmy, inFakt i iFirmy oraz pola powiązania PZ z PO w Fakturowni (`oid`, `invoice_numbers`) i wFirmie (`description`) są założeniem, do potwierdzenia na koncie testowym przed użyciem produkcyjnym. Testy używają syntetycznych nagrań, bez żywych wywołań.
4. Sekrety ERP (tokeny `ERP_FAKTUROWNIA_TOKEN`, `ERP_WFIRMA_*`, `ERP_INFAKT_API_KEY`, `ERP_IFIRMA_EXPENSE_KEY`) wyłącznie z env, nigdy w konfiguracji, URL ani komunikatach błędów.
5. Import plikowy działa niezależnie od ERP: mapowanie kolumn w `mappings/<nazwa>.v<N>.json`, każda zmiana mapowania to nowa wersja, a stare rekordy zachowują swoją `mapping_version`.

## Kryteria wyboru, gdy użytkownik nie wskaże

Konto testowe bez kosztu, odczyt PO i przyjęć przez API, brak agenta po stronie klienta, stabilny schemat.

## Konsekwencje

- Wybór ERP to konfiguracja, a nie decyzja kodu; dodanie kolejnego adaptera to nowy plik w `providers/` i wpis w rejestrze.
- Interfejs `ErpAdapter` bez zmian.
- Powiązanie dostawcy (`counterparty_id`) dodaje M3-T02; do tego czasu rekord niesie `supplier_nip_hash` (SHA-256 NIP).
