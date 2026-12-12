# ADR-0028: Kreator instalacji

- Status: przyjęty
- Data: 2026-12-12
- Powiązane: ADR-0025, ADR-0027

## Kontekst

`install.sh` jest idempotentny, ale wymaga znajomości zmiennych środowiskowych, Dockera i warunków wstępnych. Osoby nietechniczne potrzebują prostej ścieżki.

## Decyzja

1. Jeden plik wejściowy `infra/install/install-wizard.sh` z pomocnikami w `infra/install/lib/`. Kreator nie duplikuje logiki `install.sh` i `update.sh`, tylko zbiera parametry, sprawdza zależności i je wywołuje.
2. Pytania po polsku (opcjonalnie po angielsku), z domyślnymi wartościami. Tryby `--yes` z plikiem lub zmiennymi oraz `--dry-run` (plan bez zmian).
3. Brakujące pakiety: na Debianie i Ubuntu propozycja instalacji po potwierdzeniu (oficjalne repozytorium Dockera, klucz pobierany do pliku, bez `curl | bash`). Na innych systemach tylko instrukcje.
4. Klucz modelu AI czytany bez echa, zapisywany wyłącznie w `app.env` instancji (prawa 600, poza repozytorium), nigdy w argumentach procesów, logach ani `instance.env`. Hasło administratora z istniejącego bootstrapu pokazywane raz.
5. Preset akceptacji (ADR-0025) jest tylko zapisywany i stosowany przez administratora w `/onboarding`. Kreator nie zapisuje polityk do bazy. Moduły wykonawcze, wysyłkowe i zapisujące nie są oferowane.
6. Licencja PolyForm Noncommercial i informacja o licencji komercyjnej wymagają potwierdzenia przed jakąkolwiek zmianą.
7. Ponowne uruchomienie rozpoznaje instancję i oferuje naprawę lub aktualizację.

## Konsekwencje

- Jedna prosta komenda dla nowych użytkowników, a `install.sh` pozostaje jedynym źródłem prawdy o instalacji.
- Testy na atrapach (`infra/install/test/install-wizard.sh`) nie obejmują prawdziwej instalacji na czystej maszynie ani instalacji pakietów.
- Zmiana zmiennych `install.sh` wymaga aktualizacji kreatora.

## Odrzucone alternatywy

- Kreator w przeglądarce: wymaga działającej aplikacji, a właśnie ją instalujemy.
- Zapis presetu akceptacji wprost do bazy: omija audyt i flagę `approval_policies`.
