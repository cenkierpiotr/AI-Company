# Zdjęcia agentów: serwowanie i generowanie

## Serwowanie

- Endpoint: `GET /api/v1/identity-photos/:photoRef/image`.
- `photoRef` to UUID `agent_photos.id`, ten sam co `photo_ref` w książce adresowej.
- Auth: sesja człowieka, rola >= `approver`. Brak sesji: 401. Rola `viewer`: 403.
- Odpowiedź: bajty zdjęcia, `ETag` = sha256, `x-ai-generated: ai_generated`, cache private 24h.
- 404 gdy: zdjęcie niegotowe, zły UUID, zasób poza katalogiem, hash niezgodny z webhookiem.
- Włączanie: `ACOS_PHOTO_ASSET_DIR` wskazuje katalog wspólny z Omniusem; `assetRef` z webhooka to ścieżka względna w nim.

## Avatar w UI

- `apps/web` i `apps/studio`: `photoSrc` zamienia UUID `photoRef` na endpoint.
- Bez zdjęcia: SVG `/avatars/<id>.svg` lub inicjały. Błąd ładowania obrazu: inicjały.

## Generowanie (wyłącznie przez API Omniusa)

1. `pnpm --filter @acos/core build`
2. Dry-run (lista ról z `agents/**/*.yaml`): `pnpm --filter @acos/core photos:generate`
3. Zlecenie: `pnpm --filter @acos/core photos:generate -- --apply --identities mapa.json`

- `mapa.json`: nazwa agenta z YAML -> `agent_identities.id`; role bez wpisu są pomijane.
- Zlecenie idzie przez `POST /api/jobs/batch-query` Omniusa. Zero skryptów przeglądarkowych.
- Env: `ENGINE_WEBHOOK_SECRET` (z `.env` Omniusa na serwerze testowym, nigdy nie wypisywać), `ACOS_PHOTO_WEBHOOK_URL`, `DATABASE_URL`, opcjonalnie `OMNIUS_BASE_URL` (domyślnie `http://omnius.internal:3535`).
- Wynik wraca asynchronicznie na `POST /api/v1/identity-photos/webhook` (podpis `X-Nexus-Signature`), co ustawia `ready`.
- Webhook jest rejestrowany w `apps/core/src/index.ts` gdy `ACOS_PHOTO_WEBHOOK=1` i w SecretStore jest `ENGINE_WEBHOOK_SECRET` (bez sekretu: ostrzeżenie w logu, trasa nieaktywna).
- Omnius niedostępny: zapis `fallback` (awatar z inicjałami i etykietą AI), zlecenie można ponowić. Testy używają fake fetch.
- Dane syntetyczne (Lumera); zdjęcia przedstawiają fikcyjne osoby, oznaczone etykietą AI (art. 50 AI Act).

## Generowanie 1000 zdjęć lokalnie Fluxem (decyzja 06.12.2026)

- Silnik: Flux 2 Klein 4B przez Wan2GP na serwerze testowym (RTX 3060), 768x768, 4 kroki. Narzędzia: `tools/photos-flux/gen-manifest.py` (manifest 500 K / 500 M, wiek 22-64) i `run-flux.py`.
- Katalog roboczy na serwerze testowym: `/root/acos-photos` (`manifest.json`, `out/pNNNN.jpg`, `STATUS.txt`, `DONE`). Status: `cat STATUS.txt` (format X/Y).
- Wznawialny (pomija gotowe pliki), guard 06:55-18:50 (kod 75 = pauza), flock `/tmp/acos-photos.lock`, cron root 06:56 codziennie.
- Po zakończeniu: skopiować `out/` do `ACOS_PHOTO_ASSET_DIR`, wpisy `agent_identities` + `agent_photos` (ready), oznaczenie AI.

## Import gotowych 1000 zdjęć (`photos:import`)

Zdjęcia (1000 JPG, Git LFS) i manifest są w repo: `assets/agent-photos/` (`pNNNN.jpg`, `manifest.json`). Import: `--manifest assets/agent-photos/manifest.json --photos assets/agent-photos`. Kopia robocza na serwerze testowym: `/root/acos-photos`.

1. `pnpm --filter @acos/core build`
2. `DATABASE_URL=... ACOS_PHOTO_ASSET_DIR=... pnpm --filter @acos/core photos:import -- --manifest <photos-manifest.json> --photos <katalog zdjęć> [--genders genders.json] [--report raport.json]`

- Kopiuje `pNNNN.jpg` do `ACOS_PHOTO_ASSET_DIR/agents/pNNNN.jpg` (`assetRef` = `agents/pNNNN.jpg`), liczy sha256, zapisuje wpis `agent_photos` ze statusem `ready` i etykietą `ai_generated` (job `import-pNNNN`).
- Idempotentny: zdjęcia z istniejącym jobem `import-pNNNN` są pomijane, tożsamości, które już mają zdjęcie (`ready`/`requested`), nie dostają kolejnego.
- Mapowanie deterministyczne, 1 zdjęcie na tożsamość: tożsamości z `agent_identities` w kolejności `created_at, id`, zdjęcia w kolejności id. Schemat tożsamości nie ma pola płci (imię jest zaszyfrowane w `pii_vault`), więc zgodność płci działa przez opcjonalny `--genders` (`{"<identity_id>": "K"|"M"}`): wtedy bierze się pierwsze wolne zdjęcie tej płci, a gdy zabraknie, pierwsze wolne. Bez wpisu: kolejność.
- Mapuje tyle zdjęć, ile jest tożsamości. Reszta to pula zapasowa (nie ma wpisu w DB, bo `agent_photos.identity_id` jest wymagane); w raporcie status `pool`. Kolejny przebieg po dodaniu tożsamości przydziela zdjęcia z puli.
- Brak pliku zdjęcia: status `missing_file`, import idzie dalej.
- Testy: `apps/core/test/identity-photo/photo-import.test.ts` (fake store i fs, bez bazy).

## Próba na bazie testowej (06.12.2026)
Migracje + 5 tożsamości + 7 zdjęć: `photos:import` przydzielił 5 (status `ready`), pula 995, drugi przebieg 0 nowych (idempotentny). Produkcyjny import: ten sam przebieg z pełnym katalogiem po utworzeniu tożsamości agentów. `run-flux.py` ma `FORCE_WINDOW=1` (jednorazowe obejście guardu godzinowego, tylko za zgodą właściciela).

## Seed tożsamości agentów (`identities:seed`), przed `photos:import`

`photos:import` mapuje zdjęcia na istniejące `agent_identities`, więc najpierw trzeba je utworzyć.

1. `pnpm --filter @acos/core build`
2. Dry-run (bez bazy, sprawdza generację i unikalność stylów): `pnpm --filter @acos/core identities:seed -- --count 1000 --dry-run`
3. Seed: `pnpm --filter @acos/core identities:seed -- --count 1000 --genders-out genders.json`
4. Import zdjęć: `... photos:import -- --manifest <manifest> --photos <katalog> --genders genders.json`

- Env jak w core: `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD_FILE`, `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, `SECRETS_AGE_KEY_FILE`. Szyfrowanie PII realne (`PiiVaultRepo` + `SubjectKeys`), imię, nazwisko i e-mail trafiają tylko do `pii_vault`.
- Dane syntetyczne (Lumera): 50% K / 50% M, polskie imiona i nazwiska (żeńskie formy -ska/-cka), e-mail `imie.nazwisko@lumera.example`. Brak realnych osób.
- Etykiety `agent-0001..agent-NNNN` mapują się na stały `agent_id` (UUID v5), z wierszami `people(kind=agent)` i `agent_worker_profiles` (wymagane przez FK). Idempotentny: istniejące pomijane, tożsamość bez profilu (po przerwaniu) dostaje wersję 1. Dane agenta `i` nie zależą od `--count`, więc zwiększenie N dokłada tylko nowych.
- Profil: `jobTitle` z katalogu 20 działów (`seed-data.ts`, na bazie (dokument roboczy, poza tym repozytorium) i `agents/**`), rozkład ważony (np. obsługa klienta 11%, sprzedaż 9%).
- Styl: generator zachłanny i deterministyczny. Cechy (3 z 30), zwroty (2 z 36), ton (5), formalność (19 kroków), długość zdania (25). Kandydat jest przyjęty, gdy podobieństwo do wszystkich wcześniejszych <= `DEFAULT_STYLE_SIMILARITY_THRESHOLD` (0,8) minus margines 0,02. Próg w kodzie produkcyjnym bez zmian. Test sprawdza 1000 (i 1500) agentów każdy z każdym; przestrzeń jest wystarczająca, przy N rzędu kilku tysięcy generator zgłosi wyczerpanie (wtedy rozszerzyć pule `TRAIT_POOL`/`PHRASE_POOL`).
- Wyjście `genders.json`: `{identity_id: "K"|"M"}` dla wszystkich N (także już istniejących), gotowe do `photos:import --genders`.
- Koszt: `addProfileVersion` czyta aktywne style innych agentów, więc seed 1000 jest O(N^2) po stronie SQL (rzędu minut). Seed wymaga, by w bazie nie było innych aktywnych stylów zbyt podobnych do wygenerowanych.
- Testy: `apps/core/test/agent-identity/identities-seed.test.ts` (fake port, bez bazy), `identities-seed.int.test.ts` (Postgres, `ACOS_TEST_DATABASE_URL`).

## Próba pełnej skali (06.12.2026, baza testowa serwera testowego)
`identities:seed` 1000 w 23 s, potem `photos:import` z 1000 zdjęciami i `--genders`: przydzielono 1000, `ready` 1000, brak brakujących plików, zgodność płci tożsamość-zdjęcie 1000/1000. Produkcja: ten sam ciąg komend na docelowej bazie po `install.sh`.

## Import na instancji (07.12.2026)

Świeża instalacja na serwerze testowym (e2e z E2E_KEEP): `identities:seed` 1000 (profile 1000), `photos:import`: przydzielono 1000, `agent_photos` ready=1000, 141 MB w ACOS_PHOTO_ASSET_DIR. Wywołanie w kontenerze core: DATABASE_URL z ACOS_DB_APP_USER i ACOS_DB_APP_PASSWORD_FILE.
