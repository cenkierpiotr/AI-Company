# ADR-0023: Kolejność wdrażania działów i tryb draft dla akcji wychodzących (fale 47-53)

## Status

Accepted, 2026-12-06. Zasada trybu draft zastąpiona częściowo przez [ADR-0025](0025-polityki-akceptacji.md) (2026-12-10).

## Kontekst

Audyt kompletności wykrył 81 obszarów firmy. Część z nich nie ma jeszcze implementacji w AI Company OS.

Fale 47-53 dodają brakujące działy jako moduły w `apps/core/src/<dzial>`. Każdy moduł otrzymuje migrację SQL, proces w YAML, agentów oraz flagę `<MODUL>_ENABLED`, domyślnie wyłączoną. Moduły mają być niezależne i włączane świadomie. Wdrożenie nie może omijać kontroli człowieka tam, gdzie człowiek ją włączył (od ADR-0025: polityki akceptacji).

## Decyzja

Kolejność wdrażania działów:
1. P1: księga główna, sprzedaż fakturowana, projekty i PMO, profile firmy i tryb jednoosobowy.
2. Ryzyko i kontrola.
3. Budżet, zarząd i płace.
4. ISMS, QMS, ITSM i BHP.
5. Zakupy, produkcja, utrzymanie i portale.
6. PR, IR, nieruchomości, B+R, BI i grupa.

Stan z 2026-12-06 (do czasu wdrożenia ADR-0025): akcje wychodzące (wysyłka maila, płatność, podpis, deklaracja urzędowa, publikacja) działają w trybie draft i czekają na approval człowieka. Od ADR-0025 nie jest to zasada bezwzględna: człowiek ustawia w politykach akceptacji, gdzie akceptuje (`auto`, `auto_notify`, `require_approval`). Istniejące instancje zachowują draft (migracja na `require_approval`), a `data_deletion` pozostaje twardą podłogą z akceptacją.

Podpis wykonuje wyłącznie człowiek, zgodnie z ADR-0014. Agent przy próbie decyzji zastrzeżonej człowiekowi otrzymuje `FORBIDDEN`.

W trybie jednoosobowym obowiązuje reguła czterech oczu przez drugą osobę lub opóźnienie (od ADR-0025 jako ustawienie, domyślnie ON poza presetem Pełna swoboda). Zewnętrzne adaptery pozostają wyłącznie fake do czasu osobnej decyzji właściciela. Dane w środowiskach i testach są wyłącznie syntetyczne.

## Konsekwencje

Moduły pozostają niezależne i są scalane osobno do `main`. `test:int` na serwerze testowym zostaje odroczony na koniec, zgodnie z decyzją właściciela z 6.12.

Otwarte decyzje właściciela:
- Go/No-Go dla DPIA,
- progi M5,
- granice księgowości: pełna księgowość czy szkice dla biura.
