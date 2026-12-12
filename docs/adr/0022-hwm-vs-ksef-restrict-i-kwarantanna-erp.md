# ADR-0022: Konflikt lokalnego HWM z flagą `restrictToPermanentStorageHwmDate` w eksporcie KSeF oraz kwarantanna złego rekordu ERP

Status: Accepted (opcja A, decyzja właściciela 2026-12-05). Data: 2026-12-05.

## Kontekst

Eksport KSeF i import ERP opierają się na lokalnym HWM. ADR-0021 stwierdzał, że pola `restrictToPermanentStorageHwmDate` nie ma w typach. Ten zapis jest nieaktualny i wymaga korekty po decyzji.

## Stan faktyczny

1. `packages/connectors/ksef-read/src/export.ts` wysyła `restrictToPermanentStorageHwmDate` domyślnie (`restrictToHwm ?? true`) dla `dateType = PermanentStorage` w `POST /invoices/exports`. Nie zgadza się to z ADR-0021.
2. Lokalny HWM eksportu KSeF to `max(window_to)` z uruchomień ze statusem `ok`. Nowe okno ma `from = min(HWM - 1 h, now - 1 s)`. Brak HWM oznacza 30 dni wstecz. Kod nie czyta HWM zwróconego przez MF i nie porównuje obu wartości. Deduplikacja odbywa się po numerze KSeF.
3. Import ERP używa `since = min(HWM - 1 h, now - 1 s)`, a HWM to `max(started_at)` uruchomień ze statusem `ok`. Rekord z błędem zapisu daje `failure`, status `partial` lub `failed`, a tylko `ok` przesuwa HWM. Poprawne rekordy zapisują się, dublety odrzuca klucz `provider:kind:externalId`. Zły rekord jest ponawiany przy każdym biegu i zatrzymuje HWM, bez osobnej kwarantanny.

## Opcje

HWM:

- A: Zostawić stan obecny.
- B: Wyłączyć flagę (`restrictToHwm = false`).
- C: Zapisywać HWM z MF jako dolną granicę.

ERP:

- A: Blokada, stan obecny.
- B: Kwarantanna po N próbach z alertem.
- C: Kwarantanna z ręcznym zwolnieniem.

## Rekomendacja

Do decyzji właściciela: dla HWM wybrać opcję A do czasu konta KSeF, potem opcję C. Dla ERP wybrać opcję B. Weryfikacja na żywo wymaga kont testowych, których obecnie nie ma. Po decyzji należy skorygować wpis w ADR-0021 dotyczący braku pola `restrictToPermanentStorageHwmDate` w typach.

## Konsekwencje

- HWM A: brak zmian, ale pozostaje ryzyko rozjazdu lokalnego HWM z HWM z MF.
- HWM B: możliwa zmiana semantyki eksportu i potrzeba osobnych testów.
- HWM C: trzeba czytać HWM z MF i porównywać go z lokalnym, co wymaga testów na kontach testowych.
- ERP B: zły rekord nie będzie blokował HWM po N próbach, ale pojawi się kwarantanna, alert i potrzebny proces operacyjny.

## Implementacja (W46, opcja A zaakceptowana)

- Migracja `0160_erp_import_quarantine.sql`: tabela `erp_import_quarantine` (klucz `provider:kind:externalId`, status quarantined/released/rejected/resolved, bez tresci rekordu) i licznik `quarantined` w `erp_import_runs`.
- Zly rekord PO/PZ (blad zapisu lub parsowania z identyfikatorem) trafia do kwarantanny i zadania w skrzynce decyzji (typ `erp_import_quarantine`); bieg konczy sie `ok`, HWM sie przesuwa. Bledy zrodla (fetch) i magazynu kluczy nadal blokuja HWM.
- A2: `POST /api/v1/p2p/erp-import/quarantine/release|reject` (admin, body `{externalKey}`), `GET .../quarantine`. Zatwierdzenie cofa okno nastepnego biegu do biegu, w ktorym rekord padl; odrzucenie oznacza rekord. Zdarzenia audytu: `erp.import.quarantined`, `erp.quarantine.released`, `erp.quarantine.rejected`.
