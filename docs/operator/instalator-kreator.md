# Kreator instalacji AI Company OS

Kreator prowadzi przez instalację krok po kroku, zadaje krótkie pytania z sensownymi domyślnymi odpowiedziami i sam wywołuje istniejący `install.sh`. Nie wysyła niczego na zewnątrz.

## Wymagania

- Serwer lub komputer z Linuksem (najprościej Debian lub Ubuntu), min. 4 GB RAM i 10 GB wolnego miejsca.
- Docker z Compose v2 (min. 2.24), `git`, `openssl`, `curl`, `jq`, `age-keygen`. Czego brakuje, kreator wykryje. Na Debianie i Ubuntu zaproponuje instalację z pakietów i z oficjalnego repozytorium Dockera (po Twojej zgodzie). Na innych systemach pokaże dokładne instrukcje.
- Wolne porty: wybrany port aplikacji oraz port aplikacji + 2000 (baza danych).
- Konto z uprawnieniem do Dockera. `sudo` jest używane tylko przy instalacji pakietów.

## Uruchomienie

```bash
bash infra/install/install-wizard.sh
```

Angielski interfejs: `--lang en`. Pomoc: `--help`.

## Co robi każdy krok

1. Licencja: pokazuje PolyForm Noncommercial 1.0.0 oraz informację o licencji komercyjnej (`COMMERCIAL.md`). Bez potwierdzenia instalacja się nie rozpocznie.
2. Pytania: nazwa firmy, nazwa instancji, port, login pierwszego administratora, tryb akceptacji, moduły działowe, monitoring, kopie poza serwer, klucz modelu AI.
3. Tryb akceptacji (Pełna swoboda, Zrównoważony, Ostrożny) jest tylko zapisywany. Zastosujesz go w panelu `/onboarding`. Płatności, podpis elektroniczny, rozliczenia podatkowe i usuwanie danych zawsze wymagają zatwierdzenia człowieka.
4. Sprawdzenie zależności, portów, dysku i pamięci.
5. Plan: lista wszystkiego, co zostanie zrobione. Dopiero po Twoim potwierdzeniu kreator coś zmienia.
6. Zapis `instance.env` (bez sekretów) i `app.env` (z kluczem modelu, prawa 600, poza repozytorium), uruchomienie `install.sh`, oczekiwanie na gotowość aplikacji.
7. Podsumowanie: adres, login, hasło jednorazowe administratora (pokazane raz, nie trafia do logów) i następne kroki.

Klucz modelu wpisujesz bez podglądu na ekranie. Trafia wyłącznie do `app.env` instancji. Bez klucza instancja działa w trybie demonstracyjnym (atrapa modelu), co kreator wyraźnie zaznacza. Moduły wykonujące akcje na zewnątrz (wysyłka, zapis do KSeF, przelewy) są wyłączone i kreator ich nie oferuje.

## Tryby bez pytań

```bash
bash infra/install/install-wizard.sh --dry-run                       # tylko plan, nic nie zmienia
bash infra/install/install-wizard.sh --yes --accept-license --config instance.env
```

Plik konfiguracji ma format `KLUCZ=wartość` (wzór: `infra/install/instance.env.example`). Zmienne środowiskowe mają pierwszeństwo przed plikiem. Klucz modelu podaj przez `ACOS_LLM_API_KEY` i `ACOS_LLM_MODEL` albo `LLM_API_KEY_FILE`, nie w pliku w repozytorium. `--install-deps` zgadza się na instalację brakujących pakietów (Debian, Ubuntu).

## Ponowne uruchomienie

Kreator rozpoznaje istniejącą instancję i proponuje naprawę (ponowne uruchomienie `install.sh`, dane i sekrety zostają) albo aktualizację (`--update <wersja>`, używa `update.sh` z kopią zapasową i wycofaniem przy błędzie).

## Kody wyjścia

0 sukces, 2 błędna konfiguracja lub brak zgody na licencję, 3 brakujące narzędzia, 4 anulowano, 5 aplikacja nie odpowiedziała w czasie.

## Rozwiązywanie problemów

- Brak dostępu do Dockera: dodaj użytkownika do grupy `docker` i zaloguj się ponownie.
- Port zajęty: wybierz inny port, kreator sprawdza też port bazy (port + 2000).
- Aplikacja nie odpowiada: zajrzyj do `wizard.log` w katalogu instancji i do logów kontenerów, potem uruchom kreator ponownie (naprawa jest bezpieczna).
- Zgubione hasło administratora: zob. `docs/operator/rozwiazywanie-problemow.md`.
- Brak publicznego adresu: aplikacja słucha tylko na `127.0.0.1`. Do dostępu z sieci użyj reverse proxy z TLS.
