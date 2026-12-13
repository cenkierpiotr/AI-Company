# Zmienne środowiskowe ACOS

> **Uwaga:** zmienne z sufiksem `_FILE` wskazują ścieżkę do pliku z sekretem (Docker secrets), nigdy wartość. Sekrety nie trafiają do repozytorium ani do logów. Kolumna "Wymagana" dotyczy danego komponentu. Lista wyciągnięta z kodu (`process.env`, `env[...]`, `from-env.ts`); pominięto zmienne testowe (`E2E_*`, `ACOS_TEST_DATABASE_URL`).

## Rdzeń (core)

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `PORT` | nie | `3000` | Port HTTP. |
| `POSTGRES_HOST` | tak | w compose: `postgres` | Host bazy PostgreSQL. |
| `POSTGRES_USER` | tak | w compose: `acos` | Użytkownik bazy. |
| `POSTGRES_DB` | tak | w compose: `acos` | Nazwa bazy. |
| `POSTGRES_PASSWORD_FILE` | tylko serwis `migrate` i tryb legacy | - | Plik z hasłem superusera PostgreSQL. W compose jest montowany wyłącznie do serwisu `migrate` (profil admin) i postgres; core i agent-worker go nie dostają (łączą się loginem `ACOS_DB_APP_USER`). |
| `ACOS_DB_APP_USER` | w compose tak | puste (tryb legacy poza compose; `install.sh` ustawia `acos_app`) | Login runtime bez uprawnień admina (członek `app_rw`, np. `acos_app`). Gdy ustawiony, core i worker łączą się nim; admin (`POSTGRES_USER`) służy tylko migracjom i provisioningowi. Zob. `docs/runbooks/db-roles.md`. |
| `ACOS_DB_APP_PASSWORD_FILE` | gdy `ACOS_DB_APP_USER` | - | Plik z hasłem loginu aplikacyjnego. |
| `ACOS_DB_WORKER_PASSWORD_FILE` | gdy `ACOS_DB_WORKER_USER` | - | Plik z OSOBNYM hasłem loginu workera (rola `app_worker`); instalator generuje `secrets/acos_worker_password`. Worker nie dostaje `acos_app_password` ani `ACOS_DB_APP_USER`, a jego środowisko to wąski `worker.env` (bez `MINIO_*`, `LLM_ANTHROPIC_*`, webhooków). |
| `ACOS_DB_REQUIRE_NONSUPERUSER` | nie | w compose `1` (poza compose `0`) | `1`: core nie startuje, gdy rola runtime ma superuser/createrole/createdb/bypassrls (w trybie `ACOS_DB_APP_USER` zawsze). |
| `ACOS_DB_ADMIN_URL` | nie | - | Adres admina dla `packages/db/dist/cli.js` (migracje, `provision-app-role`); fallback `DATABASE_URL`, potem `POSTGRES_*`. |
| `DATABASE_URL` | nie | - | Adres bazy używany przez `packages/db` i CLI audytu; ustawiona włącza też trwałe magazyny (jak `ACOS_PERSISTENT_STORES`). Compose jej nie przekazuje (adres zawierałby hasło): trwałość daje `ACOS_PERSISTENT_STORES`. |
| `ACOS_PERSISTENT_STORES` | nie | w compose `1`; poza compose wyłączone | `1` (albo `NODE_ENV=production`, albo `DATABASE_URL`): skrzynka, zatwierdzenia i control-plane (manifesty, procesy, zadania) w Postgresie zamiast w pamięci procesu. |
| `ACOS_APP_ENV_FILE` | nie | `/dev/null` (compose); `install.sh` ustawia `<instancja>/app.env` | Ścieżka do pliku `env_file` Compose z konfiguracją aplikacji (LLM, SMTP, MinIO, SSRF, compliance, sekrety). Szablon: `infra/compose/app.env.example`, bezpieczne domyślne: `infra/compose/app-defaults.env`. Flagi `*_ENABLED` i parametry modułów mają domyślne w `app-defaults.env`, a wpis w `app.env` je nadpisuje. `compose.env` instalator odtwarza tylko w bloku `ACOS-MANAGED`; własne wpisy operatora poniżej znacznika END zostają przy ponownej instalacji. |
| `NATS_BOX_NETWORK` | nie | - | Tylko `infra/nats/apply-streams.sh`: nazwa sieci Compose; uruchamia kontener `natsio/nats-box` (obraz z `NATS_BOX_IMAGE`) zamiast CLI `nats` na hoście. `install.sh` używa tego trybu, więc port NATS nie jest wystawiany. |
| `NATS_BOX_IMAGE` | nie | `natsio/nats-box:0.14.5` | Tylko `apply-streams.sh`: obraz nats-box. |
| `NATS_URL` | tak | - | Adres serwera NATS. |
| `NATS_TOKEN_FILE` | tak, gdy brak `NATS_USER` | - | Plik z tokenem NATS (wspólny token; tylko `nats-test`/dev, instalacje compose używają kont per usługa). |
| `NATS_USER`, `NATS_PASSWORD_FILE` | nie | - | Tryb kont per usługa z ACL (`infra/nats/nats.users.conf`): użytkownik `core` lub `agent-worker` i plik z jego hasłem; z `NATS_USER` token jest ignorowany. Compose ustawia je per usługa (core i worker mają osobne hasła `NATS_CORE_PASSWORD_FILE`, `NATS_WORKER_PASSWORD_FILE` w `compose.env`), nie ustawiaj ich w `app.env`. Opis: `docs/runbooks/nats-acl.md`. |
| `SECRETS_FILE` | tak | w compose: `/var/lib/acos/secrets.json` | Magazyn sekretów szyfrowany age (wolumen `core-secrets`). |
| `SECRETS_AGE_RECIPIENT` | tak | - | Odbiorca age (klucz publiczny `age1...`). W compose wymagany w `.env` (`SECRETS_AGE_RECIPIENT`); `install.sh` wpisuje go z `age.pub`. |
| `SECRETS_AGE_KEY_FILE` | tak | w compose: `/run/secrets/age_key` | Plik z kluczem prywatnym age (Docker secret). Na hoście ścieżkę podaje `AGE_KEY_FILE` w `.env` (poza repo). |
| `WEB_DIR` | nie | - | Katalog statyczny UI. |
| `AUDIT_WORM_DIR` | tak w produkcji | - (compose: `/var/lib/acos-worm`) | Katalog kotwic audytu (`anchors.jsonl`). Przy `NODE_ENV=production` core odmawia startu bez niego. W compose montowany z `AUDIT_WORM_HOST_DIR` (domyślnie wolumen `core-worm`; produkcyjnie podmontuj katalog drugiego hosta). |
| `ACOS_ALLOW_NO_WORM` | nie | `0` | `1` = świadomy wyjątek: produkcja startuje bez `AUDIT_WORM_DIR` (ostrzeżenie w logu przy każdym starcie). |
| `ACOS_INSECURE_COOKIES` | nie | wyłączone (cookie `Secure`) | `1` wyłącza `Secure`; tylko lokalny HTTP. |
| `ACOS_TRUST_PROXY` | nie | wyłączone | Puste/`0`/`false` = wyłączone, `true`, albo lista adresów/CIDR po przecinku. Liczba hopów powoduje błąd startu. |
| `ACOS_BEHIND_PROXY` | nie | brak | `0` wycisza ostrzeżenie startowe o braku `ACOS_TRUST_PROXY` w produkcji (rdzeń bez reverse proxy). |
| `ACOS_BOOTSTRAP_ADMIN_PASSWORD_FILE` | nie | brak | Tylko CLI `node dist/bootstrap/admin-cli.js`: plik z hasłem pierwszego admina (min. 12 znaków); bez niego hasło jest losowe i wypisane raz. |
| `ACOS_INTENT_DLQ` | nie | włączone | `0` wyłącza przekazywanie intencji po `max_deliver` do strumienia DLQ (advisory JetStream). |
| `ACOS_ERP_SSRF_DNS_CHECK` | nie | wyłączone | `1` włącza rozwiązywanie DNS, walidację adresów i pinowanie połączenia dla importu ERP. |
| `ACOS_ERP_ALLOW_PRIVATE` | nie | wyłączone | `1` dopuszcza adresy prywatne/http dla importu ERP (tylko z `ACOS_ERP_SSRF_DNS_CHECK=1`). |
| `ACOS_OUTBOUND_ALLOWED_HOSTS` | nie | puste | Lista `host` lub `host:port` po przecinku, jawnie zaufana dla wywołań wychodzących z konfiguracji (klient Omniusa `OMNIUS_BASE_URL`, dostawcy LLM `LLM_CODIX_URL`, `LLM_GEMINI_URL`, brama workera `ACOS_LLM_BASE_URL`). Host z listy może być prywatny lub w CGNAT (np. sieć VPN) i po http; metadane chmury i loopback po DNS pozostają zablokowane. W produkcji adres Omniusa (konfigurowany przez `OMNIUS_BASE_URL`) musi tu być. |
| `ACOS_OUTBOUND_ALLOW_PRIVATE` | nie | wyłączone | `1` dopuszcza adresy prywatne dla wywołań wychodzących spoza allowlisty. |
| `ACOS_OUTBOUND_GUARD` | nie | tylko `NODE_ENV=production` | `1` wymusza strażnika DNS/SSRF (rozwiązanie DNS, walidacja każdego adresu, pinowanie połączenia, brak przekierowań) także poza produkcją; bez flagi poza produkcją działa zwykły fetch. |
| `ACOS_INSTANCE_ID` | nie | `acos` | Identyfikator instancji. |
| `ACOS_SYSTEM_ACTOR_ID` | nie | `00000000-0000-4000-8000-000000000001` | Identyfikator aktora systemowego. |
| `ACOS_OMNIUS_WEBHOOK_REQUIRE_TIMESTAMP` | nie | wyłączone | `1` wymaga nowego formatu podpisu webhooka Omniusa (`X-Nexus-Timestamp`, HMAC po `timestamp.body`); bez flagi akceptowany jest też stary format (z ostrzeżeniem w logu). Patrz `docs/integrations/omnius-webhook-signature.md`. |
| `VAPID_SUBJECT` | nie | `mailto:admin@localhost` | Podmiot VAPID (powiadomienia push). |
| `CHATOPS_RP_ID` | nie | ustala kod | Relying Party ID (WebAuthn). |
| `CHATOPS_ORIGIN` | nie | ustala kod | Origin (WebAuthn). |
| `CHATOPS_AMOUNT_THRESHOLD_MINOR` | nie | `100000` | Próg kwoty w groszach (1000 PLN). |
| `MAIL_OWN_DOMAINS` | nie | puste | Własne domeny, lista po przecinku. |
| `MAIL_EXECUTIVES` | nie | puste | Adresy kadry zarządzającej, lista po przecinku. |
| `LLM_DAILY_LIMIT_PER_AGENT` | nie | `1000` | Wywołań LLM na dobę na agenta. |
| `CORE_INTERNAL_URL` | nie | `http://127.0.0.1:$PORT` | Wewnętrzny adres core (aplikacja web). |

## Poczta

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `MAIL_MODE` | nie | `draft` | W trybie `draft` nic nie wychodzi. `smtp` działa tylko gdy `MAIL_MODE=smtp` ORAZ `MAIL_REAL_DECISION_REF` pasuje do `^[A-Za-z0-9._:-]{1,128}$`. |
| `MAIL_REAL_DECISION_REF` | w trybie smtp | - | Referencja decyzji właściciela. |
| `SMTP_HOST` | w trybie smtp | - | Host SMTP. |
| `SMTP_FROM` | w trybie smtp | - | Adres nadawcy. |
| `SMTP_PORT` | nie | `587` | Port SMTP. |
| `SMTP_SECURE` | nie | `false` | `true` włącza połączenie szyfrowane od początku. |
| `SMTP_USER` | nie | - | Użytkownik SMTP. |
| `SMTP_PASS` | nie | - | Hasło SMTP (sekret). |

## LLM

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `LLM_OLLAMA_URL` | nie | - | Ustawiona włącza providera Ollama. |
| `LLM_PROVIDER_ORDER` | nie | `ollama,codix,gemini,anthropic` | Lista nazw dostawców po przecinku: wymienieni idą pierwsi (np. `codix,ollama`), pozostali po nich. Fallback tylko przy 429/5xx. |
| `LLM_OLLAMA_MODEL` | nie | `qwen3.5:4b` | Model Ollama. |
| `LLM_CODIX_URL` | nie | - | Razem z `LLM_CODIX_API_KEY` włącza providera codiX. |
| `LLM_CODIX_API_KEY` | nie | - | Klucz codiX (sekret). |
| `LLM_CODIX_MODEL` | nie | `pro` | Model codiX. |
| `LLM_GEMINI_URL` | nie | - | Razem z `LLM_GEMINI_API_KEY` włącza providera Gemini. |
| `LLM_GEMINI_API_KEY` | nie | - | Klucz Gemini (sekret). |
| `LLM_ANTHROPIC_API_KEY` | nie | - | Klucz Anthropic (sekret); razem z `LLM_ANTHROPIC_MODEL` włącza providera anthropic w bramie rdzenia (llm_calls, budżet, DPA). |
| `LLM_ANTHROPIC_MODEL` | nie | - | Model Anthropic dla bramy rdzenia. |
| `LLM_ANTHROPIC_URL` | nie | `https://api.anthropic.com` | Adres bazowy API Anthropic. |
| `ACOS_DB_WORKER_USER` | nie | - | Login workera w bazie (rola `app_worker`, bez zapisu do `processors`); instalator ustawia `<ACOS_DB_APP_USER>_worker`, to samo hasło co login aplikacyjny. |
| `ACOS_SERVICE_TOKEN_TTL_DAYS` | nie | `365` | Ważność tokenu serwisowego agent-worker wydawanego przez instalator. |
| `ACOS_ALLOW_MEMORY_BLOBS` | nie | - | `1` pozwala rdzeniowi w trybie trwałym działać bez MinIO (bloby dokumentów w pamięci, tylko dev/test). |
| `LLM_GEMINI_MODEL` | nie | `gemini-2.5-flash` | Model Gemini. |
| `LLM_BUDGET_DAILY_TOKENS` | nie | `DEFAULT_LLM_BUDGET_LIMITS` w `apps/core/src/llm/budget.ts` | Dzienny limit tokenów (liczba dodatnia). |
| `LLM_BUDGET_MONTHLY_TOKENS` | nie | j.w. | Miesięczny limit tokenów. |
| `LLM_BUDGET_DAILY_PLN` | nie | `50` | Dzienny limit kosztu w PLN. |
| `LLM_BUDGET_MONTHLY_PLN` | nie | `1000` | Miesięczny limit kosztu w PLN. |
| `LLM_PRICING_JSON` | nie | brak (cena zastępcza 15/75 PLN za 1 mln tokenów in/out) | Cennik per model, np. `{"pro":{"inPerMTok":3,"outPerMTok":15,"currency":"USD"}}`; waluta PLN lub USD. Bez ceny limit PLN nie działa, więc model spoza cennika liczony jest ceną zastępczą. |
| `LLM_USD_PLN_RATE` | tak, gdy cennik ma USD | brak | Kurs USD/PLN (liczba dodatnia); brak kursu przy cenie w USD = błąd startu. |
| `ACOS_LLM_PROVIDER` | w produkcji tak | `fake` poza produkcją | Brama LLM agent-workera: `anthropic`, `openai-compatible` lub `fake`. W `NODE_ENV=production` `fake` i brak wartości to błąd startu. |
| `ACOS_LLM_EXTERNAL_DPA_CONFIRMED` | nie | ignorowana | Sama flaga nie potwierdza już umowy powierzenia (DPA, art. 28 RODO). Dostawca zewnętrzny na ścieżce bezpośredniej wymaga wpisu w rejestrze `processors` (scope `llm`, podpisana data DPA) zapisanego przez administratora trasą compliance; worker sprawdza go przy każdym wywołaniu (fail-closed). Lokalny endpoint i `fake` nie wymagają potwierdzenia. |
| `ACOS_LLM_CORE_GATEWAY_ENABLED` | nie | włączone, gdy rdzeń ma dostawcę | `1`/`0` rozstrzyga jawnie; bez wartości trasa `POST /api/v1/llm/complete` działa, gdy ustawiono `LLM_OLLAMA_URL`, `LLM_CODIX_URL`+`LLM_CODIX_KEY` lub `LLM_GEMINI_URL`+`LLM_GEMINI_KEY`. Daje budżet w Postgresie, bramkę DPA i zapis do `llm_calls`. Token serwisowy workera wolno użyć tylko dla własnego `agent_id`. |
| `ACOS_LLM_ROUTE` | nie | `auto` | Droga LLM workera: `auto` (przez rdzeń; poza produkcją ścieżka bezpośrednia po 404 trasy, w produkcji z rdzeniem tylko rdzeń), `core` (tylko rdzeń, zalecane na produkcji; worker nie potrzebuje klucza dostawcy), `direct`. |
| `ACOS_LLM_PROCESSOR_NAME` | nie | `anthropic` lub host URL | Nazwa podmiotu przetwarzającego w rejestrze `processors` sprawdzana dla dostawcy zewnętrznego na ścieżce bezpośredniej. |
| `ACOS_LLM_PROVIDER` | w produkcji tak | `fake` poza produkcją; w compose `fake` (`app-defaults.env`), co bez `ACOS_LLM_ALLOW_FAKE=1` nie wystartuje | Brama LLM agent-workera: `anthropic`, `openai-compatible` lub `fake`. W `NODE_ENV=production` brak wartości to błąd startu, a `fake` wymaga `ACOS_LLM_ALLOW_FAKE=1`. |
| `ACOS_LLM_ALLOW_FAKE` | nie | brak (fail-closed) | `1`: w produkcji dopuszcza `ACOS_LLM_PROVIDER=fake` (tryb szkiców, wyniki to tekst testowy). Musi ustawić operator jawnie w `app.env` (albo `ACOS_LLM_ALLOW_FAKE=1` w środowisku `install.sh`, który zapisze to do `app.env`); bez tego `install.sh` odmawia, a worker nie startuje. |
| `ACOS_LLM_API_KEY` / `ACOS_LLM_API_KEY_FILE` | tak (nie fake) | brak | Klucz dostawcy, tylko z env lub pliku sekretu; brak = błąd startu. |
| `ACOS_LLM_MODEL`, `ACOS_LLM_BASE_URL` | model tak; URL dla openai-compatible | Anthropic: `https://api.anthropic.com` | Model i adres bazowy API. |
| `ACOS_LLM_TIMEOUT_MS`, `ACOS_LLM_MAX_RETRIES` | nie | `60000`, `3` | Timeout jednego wywołania i liczba ponowień (429, 5xx, sieć, timeout) z wykładniczym backoffem. |
| `ACOS_LLM_BUDGET_DAILY_PLN`, `ACOS_LLM_BUDGET_MONTHLY_PLN`, `ACOS_LLM_BUDGET_DAILY_TOKENS` | nie | `20`, `400`, `500000` | Budżet procesu workera (UTC); po wyczerpaniu `BUDGET_EXCEEDED`. Cennik jak wyżej (`LLM_PRICING_JSON`). |

Niepoprawne wartości `LLM_BUDGET_*` (nie liczba lub nie dodatnia) są ignorowane i obowiązują domyślne.

## Regresja LLM

Bez `REGRESSION_LLM_URL` regresja jest wyłączona.

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `REGRESSION_LLM_URL` | nie | - | Adres modelu regresji; brak wyłącza funkcję. |
| `REGRESSION_LLM_MODEL` | nie | `regression` | Nazwa modelu. |
| `REGRESSION_LLM_API_KEY` | nie | - | Klucz (Bearer, sekret). |
| `REGRESSION_LLM_TIMEOUT_MS` | nie | `30000` | Timeout w ms. |
| `REGRESSION_LLM_ALLOWED_HOSTS` | nie | host z URL | Lista dozwolonych hostów po przecinku. |
| `REGRESSION_LLM_ALLOW_HTTP` | nie | - | `1` zezwala na http (tylko dev). |

## Baza wiedzy

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `KB_EMBEDDER_URL` | nie | - | Razem z `KB_EMBEDDER_MODEL` włącza embeddera. |
| `KB_EMBEDDER_MODEL` | nie | - | Model embeddera. |
| `KB_EMBEDDER_API_KEY` | nie | - | Klucz embeddera (sekret). |
| `KB_EMBEDDER_TIMEOUT_MS` | nie | domyślny klienta | Timeout w ms (liczba dodatnia). |

## MinIO

Bez kompletu czterech zmiennych `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET` dokumenty trafiają do magazynu w pamięci (tylko dev, znikają po restarcie).

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `MINIO_ENDPOINT` | produkcja: tak | - | `host[:port]` lub URL; schemat w URL wygrywa z `MINIO_USE_SSL`. |
| `MINIO_ACCESS_KEY` | produkcja: tak | - | Klucz dostępu. |
| `MINIO_SECRET_KEY` | produkcja: tak | - | Klucz tajny (sekret). |
| `MINIO_BUCKET` | produkcja: tak | - | Nazwa bucketa. |
| `MINIO_USE_SSL` | nie | `false` | `true` włącza SSL dla endpointu bez schematu. |
| `MINIO_ROOT_USER_FILE` | w compose | - | Plik z użytkownikiem root MinIO (ustawia instalator). |
| `MINIO_ROOT_PASSWORD_FILE` | w compose | - | Plik z hasłem root MinIO. |

## Telefonia

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `ACOS_TELEPHONY_MODE` | nie | `fake` | Tylko `live` włącza realną wysyłkę (inaczej `draft`/`fake`). Patrz ADR-0019. |
| `ACOS_TELEPHONY_ALLOWED_HOSTS` | nie | - | Allowlista hostów (SSRF), po przecinku. `live` bez niej wraca do `fake`. |
| `ACOS_TELEPHONY_ALLOW_PRIVATE` | nie | - | `1` dopuszcza hosty z sieci prywatnych (10/8, 172.16/12, 192.168/16, fc00::/7) w allowliście telefonii. Przy `NODE_ENV=production` bez flagi są blokowane; poza produkcją dozwolone zawsze. W produkcji hosty zewnętrzne wymagają https. |
| `ACOS_TELEPHONY_BLOCK_PRIVATE` | nie | - | `1` blokuje hosty 10/8, 172.16/12, 192.168/16, fc00::/7 oraz loopback (w tym `::ffff:127.0.0.1`) w każdym trybie, także gdy ustawiono `ACOS_TELEPHONY_ALLOW_PRIVATE`. Domyślnie wyłączona (legalne centrale PBX w sieci prywatnej). |
| `ACOS_TELEPHONY_ALLOW_CIDRS` | nie | - | Lista CIDR IPv4 (po przecinku) wyjatkow od domyslnej blokady CGNAT 100.64.0.0/10 w telefonii, np. `100.64.0.0/10` dla sandboxu serwera testowego. CGNAT jest blokowany w kazdym trybie (takze poza produkcja), bledy `ssrf_blocked:cgnat`. Niepoprawne wpisy sa pomijane. |
| `ACOS_TELEPHONY_PLAINTEXT_HOSTS` | nie | - | Hosty (po przecinku) sieci sandboxu, do których dane uwierzytelniające (Basic auth, hasło w body Jasmin) mogą iść po http. Poza nimi i loopbackiem klient wymaga https. |
| `ACOS_TELEPHONY_WEBHOOK_SECRET_<KOD_KANAŁU>` | nie | - | Sekret HMAC webhooka; kod kanału wielkimi literami, `-` na `_` (np. `SIP_ASTERISK`). |
| `ACOS_ARI_URL` | nie | - | Adres Asterisk ARI. |
| `ACOS_ARI_USER`, `ACOS_ARI_PASS` | nie | - | Dane ARI; działają tylko razem. |
| `ACOS_ARI_APP` | nie | `acos` | Aplikacja Stasis. |
| `ACOS_FS_URL` | nie | - | Adres FreeSWITCH (mod_xml_rpc). |
| `ACOS_FS_USER`, `ACOS_FS_PASS` | nie | - | Dane FreeSWITCH; tylko razem. |
| `ACOS_FS_ESL_ENABLED` | nie | - | `1` włącza klienta FreeSWITCH ESL (inbound); wymaga trybu live i hosta na allowliście. Domyślnie wyłączony. |
| `ACOS_AI_DISCLOSURE_ENABLED` | nie | wyłączone | Tylko dokładnie `1` włącza ujawnienie AI na starcie rozmowy telefonicznej i sesji czatu (art. 50 AI Act). Tekst PL konfigurowalny: `ACOS_AI_DISCLOSURE_TEXT_VOICE` i `ACOS_AI_DISCLOSURE_TEXT_CHAT` (1-500 znaków). |
| `ACOS_ERASURE_REGISTRY_ENABLED` | nie | włączone | Rejestr odmów usunięcia danych (art. 17 RODO) z blokadą kasowania danych objętych retencją jest domyślnie włączony; wyłączenie tylko jawnym opt-outem `0` (też `false`, `off`, `no`). Wymaga migracji 0520. Rejestruje `POST /api/v1/erasure/evaluate` i `GET /api/v1/erasure/refusals` (admin); odmowa trafia do niezmiennego rejestru. |
| `ACOS_AI_DISCLOSURE_ENABLED` | nie | wyłączone w kodzie; w compose włączone (`app-defaults.env`) | Tylko dokładnie `1` włącza ujawnienie AI na starcie rozmowy telefonicznej i sesji czatu (art. 50 AI Act). Tekst PL konfigurowalny: `ACOS_AI_DISCLOSURE_TEXT_VOICE` i `ACOS_AI_DISCLOSURE_TEXT_CHAT` (1-500 znaków). |
| `ACOS_IMAGE_AI_METADATA_ENABLED` | nie | wyłączone | Tylko dokładnie `1` osadza etykietę AI (XMP/IPTC, a dla innych formatów sidecar JSON) w obrazach twarzy syntetycznych przy imporcie. |
| `ACOS_FS_ESL_HOST`, `ACOS_FS_ESL_PORT` | nie | -, `8021` | Host i port Event Socket; host podlega allowliście i polityce SSRF (`ACOS_TELEPHONY_BLOCK_PRIVATE`). |
| `ACOS_FS_ESL_PASS_FILE`, `ACOS_FS_ESL_PASS` | nie | - | Hasło ESL: ścieżka pliku (preferowane) albo wartość. Nie trafia do logów. |
| `ACOS_FS_ESL_TLS` | nie | - | `1` włącza TLS dla klienta ESL (node:tls zamiast TCP); certyfikat serwera jest zawsze weryfikowany (`servername` = host). Host nie wymaga wpisu w `ACOS_TELEPHONY_PLAINTEXT_HOSTS`, a walidacja DNS/SSRF działa jak bez TLS. |
| `ACOS_FS_ESL_TLS_CA` | nie | - | Ścieżka do pliku CA (PEM) zaufanego dla serwera ESL zamiast domyślnego magazynu. Błąd odczytu wyłącza ESL. Działa tylko z `ACOS_FS_ESL_TLS=1`. |
| `ACOS_JASMIN_URL` | nie | - | Adres Jasmin SMS. |
| `ACOS_JASMIN_DLR_URL` | nie | - | Adres callbacku raportów doręczeń. |
| `ACOS_DLR_REQUIRE_SIGNATURE` | nie | wyłączone | `1` wymusza podpis HMAC-SHA256 callbacku DLR (`x-acos-dlr-signature` + `x-acos-dlr-timestamp`); sam token `x-acos-dlr-token`/`?t=` jest wtedy odrzucany (401). Inna wartość = podpis opcjonalny obok tokenu. |
| `ACOS_JASMIN_USER`, `ACOS_JASMIN_PASS` | nie | - | Dane Jasmin; tylko razem. |
| `ACOS_SMS_HTTP_URL` | nie | - | Adres generycznej bramki SMS HTTP. |
| `ACOS_SMS_HTTP_PATH` | nie | `/send` | Ścieżka wysyłki. |
| `ACOS_SMS_HTTP_BEARER` | nie | - | Token Bearer (sekret). |
| `ACOS_SMS_HTTP_HMAC` | nie | - | Sekret HMAC podpisu wychodzącego. |

## ERP

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `ERP_PROVIDER` | nie | `fake` | `fake`, `fakturownia`, `wfirma`, `infakt`, `ifirma`. |
| `ERP_IMPORT_ENABLED` | nie | wyłączone | Tylko dokładnie `1` włącza cykliczny import ERP (scheduler w rdzeniu, okno 07:00-18:30 Warszawa); wymaga skonfigurowanego dostawcy (`ERP_PROVIDER` i jego sekrety). Wymaga migracji 0155 i 0158 (atomowy claim). Patrz ADR-0018. |
| `ERP_IMPORT_LOOKBACK_DAYS` | nie | domyślna z kodu | Zakres początkowy importu wstecz w dniach (liczba całkowita 1-3650); błędna wartość wraca do domyślnej. |
| `ERP_FAKTUROWNIA_SUBDOMAIN` | dla fakturownia | - | Subdomena konta. |
| `ERP_FAKTUROWNIA_TOKEN` | dla fakturownia | - | Token API (sekret). |
| `ERP_WFIRMA_ACCESS_KEY` | dla wfirma | - | Klucz dostępu (sekret). |
| `ERP_WFIRMA_SECRET_KEY` | dla wfirma | - | Klucz tajny (sekret). |
| `ERP_WFIRMA_APP_KEY` | dla wfirma | - | Klucz aplikacji (sekret). |
| `ERP_WFIRMA_COMPANY_ID` | nie | - | Identyfikator firmy. |
| `ERP_INFAKT_API_KEY` | dla infakt | - | Klucz API (sekret). |
| `ERP_IFIRMA_USER` | dla ifirma | - | Login iFirma. |
| `ERP_IFIRMA_EXPENSE_KEY` | dla ifirma | - | Klucz wydatków w formacie hex (sekret). |

## KSeF

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `KSEF_ENV` | tak | - | `test`, `demo` albo `prod`. |
| `KSEF_CONTEXT_NIP` | tak | - | NIP kontekstu, dokładnie 10 cyfr. |
| `KSEF_TOKEN` | tak | - | Token KSeF, min. 8 znaków (sekret). |
| `KSEF_BASE_URL` | nie | wg `KSEF_ENV` | Domyślnie `https://api-test.ksef.mf.gov.pl/v2`, `https://api-demo.ksef.mf.gov.pl/v2`, `https://api.ksef.mf.gov.pl/v2`. Tylko https i domena `*.ksef.mf.gov.pl`. |
| `KSEF_PUBLIC_KEY_PEM` | narzędzie nagrywania | - | Ścieżka do klucza publicznego PEM. |
| `KSEF_OUT` | narzędzie nagrywania | - | Wyjście nagrania. |
| `KSEF_FROM` | nie | `2026-01-01` | Początek zakresu nagrywania. |
| `KSEF_TO` | nie | - | Koniec zakresu nagrywania. |
| `KSEF_EXPORT_ENABLED` | nie | wyłączone | Tylko dokładnie `1` włącza cykliczny eksport paczek (okno 07:00-18:30 Warszawa). Wymaga `KSEF_ENV`, `KSEF_CONTEXT_NIP`, `KSEF_TOKEN`. Patrz ADR-0017. |
| `ACOS_PHONE_LOOKUP_KEY` | tak na produkcji (`NODE_ENV=production`) | klucz deweloperski tylko poza produkcją | Klucz HMAC skrótu numeru telefonu (wyszukiwanie STOP w SMS). Na produkcji brak zmiennej zatrzymuje start core z błędem (`install.sh` generuje ją automatycznie, ręcznie: `openssl rand -hex 32`); zmiana klucza włącza wolniejszy skan awaryjny, skróty odbudują się przy trafieniu. |
| `ACOS_AUDIT_HMAC_KEY_FILE` | tak na produkcji (`NODE_ENV=production`) | poza produkcją stały klucz testowy | Plik z kluczem HMAC-SHA256 instancji (min. 32 bajty, hex lub tekst) dla skrótów `ref_hash` w meta audytu (`refHash`). Docker secret `acos_audit_hmac_key` tylko dla core (worker go nie dostaje); `install.sh` generuje go automatycznie, ręcznie: `openssl rand -hex 32`. Na produkcji brak klucza zatrzymuje start core. Klucz jest w kopii (`keys-*.tar.age` przez `AUDIT_HMAC_KEY_FILE` w `backup.env`) i w paczce `kek-export.sh`; jego utrata nie psuje łańcucha audytu, ale uniemożliwia korelację starych skrótów. |
| `ACOS_KSEF_PART_HOSTS` | nie | puste (bez ograniczeń) | Lista dozwolonych hostów części paczek KSeF (`host` lub `*.domena`, po przecinku). |
| `ACOS_METRICS_TOKEN` | nie | brak trasy | Token Bearer dla `GET /metrics`; bez niego trasa się nie rejestruje. |
| `KSEF_EXPORT_SUBJECTS` | nie | `Subject2` | Typy podmiotu po przecinku (`Subject1`, `Subject2`, `Subject3`, `SubjectAuthorized`). |
| `KSEF_EXPORT_LOOKBACK_DAYS` | nie | `30` | Zakres pierwszego biegu wstecz, 1-3650 dni; błędna wartość daje domyślną. |
| `KSEF_EXPORT_MAX_TASKS_PER_RUN` | nie | `5` | Maks. zadań eksportu (okno 100 dni x typ podmiotu) na jedno uruchomienie, 1-100; reszta zakresu nadrabiana kolejnymi biegami od HWM. |

Narzędzie nagrywania (`record.ts`) odmawia pracy, gdy `KSEF_ENV` nie jest `test` ani `demo`.

## Agent-worker

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `AGENT_ID` | tak | - | UUID agenta (w compose wymagany w `.env`). |
| `CORE_URL` | tak | - | Adres core. |
| `AGENT_SERVICE_TOKEN_FILE` | tak | - | Plik z tokenem serwisowym. |
| `POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD_FILE` | tak | - | Jak w core. |
| `NATS_URL`, `NATS_TOKEN_FILE` | tak | - | Jak w core. |
| `LOG_LEVEL` | nie | `info` | Poziom logowania (hasła i tokeny są redagowane). |
| `HEARTBEAT_FILE` | nie | `/tmp/heartbeat` | Plik sygnału życia. |
| `ACOS_ALLOW_HTTP_INTERNAL` | nie | - | `1` zezwala na http do core w sieci docker (do czasu mTLS). |

## Serwer MCP (HTTP)

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `ACOS_MCP_AUTH_MODE` | nie | `mtls` | `mtls`, `token` albo `either`. |
| `ACOS_MCP_HTTP_HOST` | nie | `127.0.0.1` | Adres nasłuchu. |
| `ACOS_MCP_HTTP_PORT` | nie | `8443` | Port (1-65535). |
| `ACOS_MCP_TLS_CERT_FILE` | tak | - | Certyfikat serwera. |
| `ACOS_MCP_TLS_KEY_FILE` | tak | - | Klucz prywatny serwera. |
| `ACOS_MCP_TLS_CA_FILE` | w `mtls`, `either` | - | CA do weryfikacji klientów. |
| `ACOS_MCP_TOKEN_SECRET` | w `token`, `either` | - | Sekret tokenów, min. 32 znaki. |
| `ACOS_MCP_TOKEN_MAX_TTL_SEC` | nie | `900` | Maks. czas życia tokenu (1-3600). |
| `ACOS_MCP_MAX_BODY_BYTES` | nie | `65536` | Maks. rozmiar treści (1024-1048576). |
| `ACOS_MCP_CONTROL_TOOLS_ENABLED` | nie | wyłączona | `1` publikuje narzędzia sterujące MCP (`agents_register_manifest`, `agents_create`, `processes_start`, `tasks_list`, `knowledge_query`). Zapis tylko jako szkic za zatwierdzeniem człowieka (ADR-0023, ADR-0014); klient nadal potrzebuje narzędzia w `allowedTools`. |

## Instalator i cisza nocna (`infra/install/install.sh`)

| Zmienna | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `INSTANCE_NAME` | tak | - | Wzorzec `^[a-z][a-z0-9-]{1,30}$`. |
| `APP_PORT` | tak | - | Port 1024-65535, unikalny na hoście. |
| `INSTANCE_ROOT` | nie | `/srv/acos` | Katalog instancji (sekrety, kopie, env). |
| `TZ` | nie | `Europe/Warsaw` | Strefa czasowa. |
| `NIGHT_MODE` | nie | `off` | `on` lub `off`. |
| `NIGHT_START` | nie | `1900` | Początek ciszy nocnej, HHMM. |
| `NIGHT_END` | nie | `0655` | Koniec ciszy nocnej, HHMM. |
| `BLUEPRINT_FILE`, `BRAND_LOAD_CMD` | nie | - | Brand Kit; działa tylko gdy ustawione obie. |
| `NATS_URL` | nie | `nats://127.0.0.1:4222` | Adres NATS dla `apply-streams.sh`. |
| `ACOS_DB_APP_USER` | nie | `acos_app` | Login runtime (członek `app_rw`). Instalator generuje hasło (`secrets/acos_app_password`), zapisuje `ACOS_DB_APP_PASSWORD_FILE` w `compose.env` i woła `provision-app-role`; świeża instalacja działa więc na `app_rw`. |
| `MONITORING` | nie | `off` | `on` dołącza profil Compose `monitoring` (Prometheus, blackbox, node_exporter, exporter NATS); Prometheus na `127.0.0.1:${PROMETHEUS_PORT}`. |
| `PROMETHEUS_PORT` | nie | `9090` | Port Prometheusa na loopbacku (profil `monitoring`). |
| `PROMETHEUS_RETENTION` | nie | `30d` | Retencja danych Prometheusa. |
| `ACOS_METRICS_TOKEN_FILE` | nie | ustawiana przez instalator | Plik z tokenem Bearer dla scrape `/metrics` (`secrets/metrics_token`); ten sam token trafia do `ACOS_METRICS_TOKEN` core. |
| `NODE_TEXTFILE_DIR` | nie | `/var/lib/node_exporter/textfile` | Katalog metryk textfile (kopia, restore-drill) montowany do node_exportera i wpisywany do `backup.env`. |
| `INSTALL_TIMERS` | nie | `auto` | Timery systemd kopii i restore-drill (`acos-backup-<nazwa>`, `acos-restore-drill-<nazwa>`): `auto` instaluje, gdy jest `systemctl` i prawo zapisu do `SYSTEMD_DIR`; `on` wymusza; `off` pomija. |
| `SYSTEMD_DIR` | nie | `/etc/systemd/system` | Katalog jednostek systemd dla timerów. |
| `SYSTEMCTL` | nie | `systemctl` | Polecenie systemctl (atrapa w testach). |
| `OFFSITE_REMOTE` | nie | puste | Remote rclone dla kopii off-site; trafia do `$INSTANCE_ROOT/<nazwa>/backup.env`. Puste: instalator wpisuje `ACOS_ALLOW_NO_OFFSITE=1` i ostrzega. |
| `ACOS_DRILL_AGE_IDENTITY` | nie | puste | Ścieżka klucza prywatnego age na hoście ćwiczeń; wpisywana jako `AGE_IDENTITY`. Bez niej timer restore-drill jest instalowany, ale nie włączany. |
| `KEK_RECIPIENTS` | nie | puste | Klucze publiczne age powierników (po przecinku, min. 2): instalator robi jednorazowy eksport KEK (`kek-export.sh`) do `$INSTANCE_ROOT/<nazwa>/kek-export-RRRR-MM-DD.tar.age`. |
| `ADMIN_LOGIN` | nie | puste | Login pierwszego administratora (CLI `admin-cli.js`, idempotentne). Hasło jednorazowe wypisane raz na stdout; brak endpointu HTTP. |
| `POSTGRES_HOST_PORT` | nie | `APP_PORT+2000` | Port Postgresa na `127.0.0.1` dla `backup.sh` z hosta; ustawiany przez instalator (APP_PORT musi być <= 63535). |

Instalator sam generuje sekrety do `$INSTANCE_ROOT/<nazwa>/secrets` oraz `backup.env` (chmod 600, tworzony raz, potem edytowany ręcznie) i `kek/secrets.json` (kopia SecretStore z core do `backup.sh`; odśwież ponownym uruchomieniem po rotacji KEK). Kolejność: Postgres i NATS, migracje i provisioning roli kontem admina (profil `admin`), dopiero potem core i worker.

## Flagi modułowe `*_ENABLED` (fale 47-54)

Wszystkie domyślnie wyłączone (w Compose `${X:-0}`); włącza je wyłącznie dokładna wartość `1`. Moduły działają w trybie draft (ADR-0023): akcje wychodzące wymagają approval człowieka, a porty zewnętrzne to fake do osobnej decyzji. Flagi `KSEF_EXPORT_ENABLED`, `ERP_IMPORT_ENABLED` i `ACOS_FS_ESL_ENABLED` opisano w swoich sekcjach.

| Flaga | Moduł (`apps/core/src/`) | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `AGILE_ENABLED` | `agile` | `0` | Agile: sprinty, backlog, tablica. Włącza tylko dokładnie `1`. |
| `AUDIT_ENABLED` | `internal-audit` | `0` | Audyt wewnętrzny: plany, ustalenia, zalecenia. Włącza tylko dokładnie `1`. |
| `AUTHORITIES_ENABLED` | `authorities` | `0` | Urzędy: szkice deklaracji i korespondencji (tryb draft). Włącza tylko dokładnie `1`. |
| `BANK_EXEC_ENABLED` | `collections` | `0` | Wykonanie przelewów przez bank-exec; nadal wymaga approval człowieka. Włącza tylko dokładnie `1`. |
| `BHP_ENABLED` | `bhp-esg` | `0` | BHP i ESG: zdarzenia, szkolenia, wskaźniki. Włącza tylko dokładnie `1`. |
| `BI_ENABLED` | `bi` | `0` | Business Intelligence: metryki i raporty (migracje 0430, 0431). Włącza tylko dokładnie `1`. |
| `BOARD_ENABLED` | `board` | `0` | Zarząd i rada: posiedzenia, uchwały, pakiety. Włącza tylko dokładnie `1`. |
| `BUDGETING_ENABLED` | `budgeting` | `0` | Budżetowanie i kontrola odchyleń. Włącza tylko dokładnie `1`. |
| `CHANGE_MGMT_ENABLED` | `change-mgmt` | `0` | Zarządzanie zmianą: wnioski o zmianę i oceny wpływu. Włącza tylko dokładnie `1`. |
| `CONTROLS_ENABLED` | `controls` | `0` | Kontrole wewnętrzne: rejestr kontroli i testy. Włącza tylko dokładnie `1`. |
| `FACILITIES_ENABLED` | `facilities` | `0` | Nieruchomości i obiekty: lokale, umowy najmu, zgłoszenia. Włącza tylko dokładnie `1`. |
| `GROUP_ENABLED` | `group` | `0` | Grupa kapitałowa: spółki, konsolidacja, rozliczenia wewnątrzgrupowe. Włącza tylko dokładnie `1`. |
| `HR_ENABLED` | `hr` | `0` | Kadry: pracownicy, rekrutacja, absencje (dane wrażliwe). Włącza tylko dokładnie `1`. |
| `INDUSTRY_ENABLED` | `industry` | `0` | Presety branżowe, zależne od innych flag modułowych. Włącza tylko dokładnie `1`. |
| `SMALL_TEAM_ENABLED` | `small-team` | `0` | Preset "AI do wsparcia szefa" i kreator obsady biura (tylko rekomendacje, nic nie włącza samo). Włącza tylko dokładnie `1`. |
| `INSURANCE_ENABLED` | `insurance` | `0` | Ubezpieczenia: polisy i szkody. Włącza tylko dokładnie `1`. |
| `INVESTOR_RELATIONS_ENABLED` | `investor-relations` | `0` | Relacje inwestorskie: komunikaty i pytania inwestorów (draft). Włącza tylko dokładnie `1`. |
| `ISMS_ENABLED` | `isms` | `0` | System zarządzania bezpieczeństwem informacji (ISO 27001). Włącza tylko dokładnie `1`. |
| `ITSM_ENABLED` | `itsm` | `0` | Zarządzanie usługami IT: incydenty, problemy, zgłoszenia. Włącza tylko dokładnie `1`. |
| `KNOWLEDGE_MGMT_ENABLED` | `knowledge-mgmt` | `0` | Zarządzanie wiedzą: pytania i artykuły (migracja 0414). Włącza tylko dokładnie `1`. |
| `KSEF_WRITE_ENABLED` | `authorities` | `0` | Wysyłka do KSeF; tryb execute dalej wymaga zatwierdzenia i kill-switcha. Włącza tylko dokładnie `1`. |
| `LEAN_SIXSIGMA_ENABLED` | `lean-sixsigma` | `0` | Lean i Six Sigma: projekty doskonalenia. Włącza tylko dokładnie `1`. |
| `LEDGER_ENABLED` | `ledger` | `0` | Księga główna (szkice dla biura rachunkowego). Włącza tylko dokładnie `1`. |
| `LOGISTICS_ENABLED` | `logistics` | `0` | Logistyka: przesyłki, magazyn, spedycja. Włącza tylko dokładnie `1`. |
| `MAINTENANCE_ENABLED` | `maintenance` | `0` | Utrzymanie ruchu: zasoby, przeglądy, zgłoszenia awarii. Włącza tylko dokładnie `1`. |
| `PAYROLL_ENABLED` | `payroll` | `0` | Płace: listy płac, potrącenia (dane wrażliwe). Włącza tylko dokładnie `1`. |
| `PMO_ENABLED` | `pmo` | `0` | PMO: portfel projektów i zasoby. Włącza tylko dokładnie `1`. |
| `POLICIES_ENABLED` | `policies` | `0` | Polityki firmowe: wersje, akceptacje. Włącza tylko dokładnie `1`. |
| `PORTALS_ENABLED` | `portals` | `0` | Portale zewnętrzne (klient, dostawca). Włącza tylko dokładnie `1`. |
| `PROCUREMENT_ENABLED` | `procurement` | `0` | Zakupy: zapytania ofertowe, dostawcy, zamówienia. Włącza tylko dokładnie `1`. |
| `PRODUCTION_ENABLED` | `production` | `0` | Produkcja: zlecenia, BOM, plan. Włącza tylko dokładnie `1`. |
| `PROFILES_ENABLED` | `profiles` | `0` | Profile firmy i tryb jednoosobowy. Włącza tylko dokładnie `1`. |
| `PROJECTS_ENABLED` | `projects` | `0` | Projekty: zadania, kamienie milowe. Włącza tylko dokładnie `1`. |
| `PR_ENABLED` | `pr-comms` | `0` | PR i komunikacja; publikacje tylko jako szkice. Włącza tylko dokładnie `1`. |
| `QMS_ENABLED` | `qms` | `0` | System zarządzania jakością (ISO 9001). Włącza tylko dokładnie `1`. |
| `RISK_ENABLED` | `risk` | `0` | Rejestr ryzyk i oceny. Włącza tylko dokładnie `1`. |
| `RND_ENABLED` | `r-and-d` | `0` | B+R: projekty badawcze, zgłoszenia patentowe (0420, 0421). Włącza tylko dokładnie `1`. |
| `SALES_INVOICING_ENABLED` | `sales-invoicing` | `0` | Sprzedaż fakturowana: faktury sprzedażowe jako szkice. Włącza tylko dokładnie `1`. |
| `SERVICE_BILLING_ENABLED` | `service-billing` | `0` | Rozliczanie usług abonamentowych i czasu pracy. Włącza tylko dokładnie `1`. |
| `STRATEGY_ENABLED` | `strategy` | `0` | Strategia: cele, KPI, OKR. Włącza tylko dokładnie `1`. |
| `SUPPORT_ENABLED` | `support` | `0` | Obsługa klienta: zgłoszenia, SLA. Włącza tylko dokładnie `1`. |
| `VENDOR_REGISTRIES_ENABLED` | `authorities` | `0` | Rejestry kontrahentów (żywe porty); bez flagi checkVendor używa fake. Włącza tylko dokładnie `1`. |

## Pozostałe zmienne (moduły, zdjęcia agentów, chaos, ops)

| Zmienna | Moduł | Wymagana | Domyślna | Opis |
| :--- | :--- | :--- | :--- | :--- |
| `ACOS_CHAOS_SYNTHETIC` | chaos (staging) | nie | - | `1` zezwala na syntetyczny bieg KSeF (`chaos/ksef-run.js`); ustawiana tylko w `docker-compose.staging.yml`. |
| `CHAOS_KSEF_INVOICES` | chaos (staging) | nie | `40` | Liczba faktur na zadanie w syntetycznym biegu KSeF. |
| `CHAOS_KSEF_STEP_MS` | chaos (staging) | nie | `500` | Opóźnienie kroku (ms) w syntetycznym biegu KSeF. |
| `ACOS_PHOTO_ASSET_DIR` | zdjęcia agentów | nie | /var/lib/acos-photos (compose, wolumen photo-assets) | Katalog zasobów Omniusa; ustawiony włącza obsługę zdjęć agentów po `photo_ref` (także `import-cli`). |
| `ACOS_PHOTO_WEBHOOK` | zdjęcia agentów | nie | wyłączone | `1` włącza webhook Omniusa (podpis `X-Nexus-Signature`); wymaga sekretu `ENGINE_WEBHOOK_SECRET` w SecretStore. |
| `ACOS_PHOTO_WEBHOOK_URL` | zdjęcia agentów (CLI) | tak w `generate-cli` | - | Publiczny adres webhooka przekazywany Omniusowi przy generowaniu zdjęć. |
| `ENGINE_WEBHOOK_SECRET` | zdjęcia agentów | tak dla webhooka i CLI | - | Sekret HMAC Omniusa (nigdy nie wypisywany, nie trafia do repozytorium). |
| `OMNIUS_BASE_URL` | zdjęcia agentów (CLI) | nie | - | Adres bazowy API Omniusa dla `generate-cli`. |
| `ACOS_RESTORE_TEST_AGE_IDENTITY` | ops (restore-test) | nie | - | Plik tożsamości age do deszyfrowania kopii w teście odtwarzania. |
| `ACOS_RESTORE_TEST_BACKUP_DIR` | ops (restore-test) | nie | - | Katalog kopii używany przez test odtwarzania. |
| `NATS_TOKEN` | NATS | nie | - | Token wstrzykiwany do `nats.conf` przez entrypoint z pliku sekretu; aplikacje czytają `NATS_TOKEN_FILE`. |
| `HR_RETENTION_DAYS` | hr | nie | kod (`DEFAULT_RETENTION_DAYS`) | Retencja danych kadrowych, 1-730 dni; błędna wartość daje domyślną. |
| `PAYROLL_RETENTION_DAYS` | payroll | nie | `1095` | Retencja danych płacowych, 1-3650 dni; błędna wartość daje domyślną. |
| `BUDGETING_VARIANCE_BPS` | budgeting | nie | kod (`DEFAULT_VARIANCE_BPS`) | Próg odchylenia budżetu w punktach bazowych, 1-100000. |
| `STRATEGY_KPI_ALERT_BPS` | strategy | nie | kod (`DEFAULT_KPI_ALERT_BPS`) | Próg alertu KPI w punktach bazowych, 1-100000. |
| `INDUSTRY_MODE` | industry | nie | `draft` | `live` tylko przy jawnej decyzji; wszystko inne to `draft` (ADR-0023). |
| `SALES_INVOICING_KSEF_MODE` | sales-invoicing | nie | `draft` | Tylko `sandbox` włącza wysyłkę do środowiska testowego KSeF; inne wartości (także `production`) to `draft`. |
| `PROJECTS_DIRECTORY` | projects, pmo, agile | nie | `fake` | `real` (z `PROJECTS_ENABLED=1`) podmienia fake katalog projektów w pmo i agile na adapter z modułu projects. |

## Limity, logi, telemetria, webhooki, AI HR (fale W1-W9)

Domyślnie bezpiecznie lub wyłączone; w Compose `${X:-...}`. Sekretów (`ACOS_WEBHOOK_SIGNING_KEY`) nie wpisuj do repozytorium.

| Zmienna | Moduł | Domyślna | Opis |
| :--- | :--- | :--- | :--- |
| `ACOS_CORS_ORIGINS` | core (http) | pusta (CORS wyłączony) | Dozwolone originy CORS po przecinku; puste = brak nagłówków CORS. |
| `ACOS_RATE_LIMIT` | core (http) | włączony | `off` wyłącza limit żądań (tylko dev). |
| `ACOS_RATE_LIMIT_MAX` | core (http) | `600` | Maks. liczba żądań na okno na klienta. |
| `ACOS_RATE_LIMIT_STRICT_MAX` | core (http) | `30` | Maks. liczba żądań na okno dla ścieżek wrażliwych (np. logowanie). |
| `ACOS_RATE_LIMIT_WINDOW_MS` | core (http) | `60000` | Długość okna limitu żądań w ms. |
| `ACOS_LOG_LEVEL` | core (logowanie) | `info` | Poziom logów (logger z redakcją PII). |
| `ACOS_MAIL_MAX_PER_MIN` | core (poczta) | `50` | Limit wiadomości wychodzących na minutę (spec 6.2). |
| `ACOS_AUTO_ACCREDIT` | core | (brak) | Wymuszenie wyłączenia auto-akredytacji. Sama auto-akredytacja jest domyślnie OFF i włącza ją admin przełącznikiem `auto_accreditation` (panel Ustawienia, `/api/settings/features`). `0` (lub wartość inna niż `1`) wyłącza bezwarunkowo; `1`/brak nie włącza, decyduje baza. Agent `critical` nigdy auto. |
| `ACOS_ADS_MAX_HOURLY_GROWTH_PCT` | marketing (breaker Ads) | `20` | Maks. godzinowy wzrost wydatków Ads w procentach; powyżej breaker się otwiera. |
| `ACOS_ADS_BREAKER_COOLDOWN_MS` | marketing (breaker Ads) | `21600000` (6 h) | Czas wstrzymania po otwarciu breakera; zamyka go też decyzja człowieka (reset). |
| `ACOS_ADS_MIN_BASELINE_MINOR` | marketing (breaker Ads) | `1000` | Minimalne wydatki (grosze) w poprzedniej godzinie, by liczyć wzrost procentowy. |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | core (telemetria) | pusta (no-op) | Adres OTLP; ustawiony włącza ślady OpenTelemetry. |
| `OTEL_SERVICE_NAME` | core (telemetria) | `acos-core` | Nazwa usługi w śladach. |
| `ACOS_POOL_PROCESS_ALLOWLIST` | core (pula agenta serwisowego, P1-F) | nieustawiona = procesy z `processes/*.yaml` bez kroku `approval` | Lista nazw procesów po przecinku, których zadania (agentów bez własnego rekordu w `agents`) wykonuje pula agenta serwisowego. Ustawiona (także pusta) = dokładnie ta lista. Zadanie spoza listy zostaje `queued` na logicznym agencie, z `payload.pool_hold_reason` i wpisem audytu `process.pool_task_held`. Procesy z krokami po zatwierdzeniu człowieka są domyślnie poza pulą: dodaj je tylko świadomie. Ręczne zadania (np. `e2e-worker` w `fresh-install-real.sh`) wstawiane wprost agentowi serwisowemu nie podlegają liście. |
| `ACOS_POOL_AGENT_DENYLIST` | core (pula agenta serwisowego, P1-F) | puste (zawsze: `hr-recruiter`) | Dodatkowe nazwy logicznych agentów (po przecinku), których zadań pula nigdy nie wykonuje, nawet gdy proces jest na allowliście. `hr-recruiter` (AI Act zał. III, zatrudnienie) jest zawsze wyłączony; zdjęcie go z puli wymaga osobnego wpisu `ai_systems` z właściwą klasą ryzyka. |
| `BLOBS_SYNC_IMAGE` | backup (`backup.env`, P1-E) | `amazon/aws-cli:2.17.0` | Obraz jednorazowego kontenera kopii blobów. Dla powtarzalności przypnij digest (`amazon/aws-cli@sha256:<digest>`, sprawdzisz przez `docker buildx imagetools inspect amazon/aws-cli:2.17.0`) albo wskaż lustro rejestru. |
| `ACOS_PROCESS_CONSUMER_ENABLED` | process (konsument zdarzeń) | `0` | `1` (razem z `ACOS_WORKFLOW_ENABLED=1`) uruchamia durable konsumenta JetStream `process-engine` na `evt.>`: każde poprawne zdarzenie trafia do `ProcessEngine.handle` (start procesów WorkflowRuntime). Błąd przejściowy = ponowienie, błędna koperta = term. Bez obu flag konsument nie powstaje. |
| `ACOS_SALES_TO_CASH_ENABLED` | sales-to-cash (plaster) | `0` | `1` (wymaga konsumenta, CRM, `SALES_INVOICING_ENABLED` i `LEDGER_ENABLED`) włącza reakcje: `evt.lead.received` -> firma/deal/szkic oferty, `evt.order.placed` -> szkic faktury + szkic wpisu księgowego. Tylko tryb draft, zatwierdza człowiek. |
| `ACOS_WORKFLOW_ENABLED` | process (silnik DAG W7) | `0` | `1` podłącza `WorkflowRuntime` (migracja 0441) do `ProcessEngine` i uruchamia `tick()` co 30 s. Tylko tryb draft: kroki nic nie wykonują na zewnątrz (zadania i decyzje czekają na `complete`/`fail`, `call_domain` zwraca znacznik szkicu). Bez flagi definicje grafowe są odrzucane jak dotąd. |
| `ACOS_WEBHOOKS_ENABLED` | webhooks | `0` | `1` włącza moduł webhooków wychodzących. |
| `ACOS_WEBHOOK_MODE` | webhooks | `draft` | `live` zwalnia dostawy; wszystko inne to `draft` (bez wysyłki). |
| `ACOS_WEBHOOK_ALLOWED_HOSTS` | webhooks | pusta (nic nie wychodzi) | Lista hostów po przecinku: `host` lub `*.domena` (tylko subdomeny). |
| `ACOS_WEBHOOK_SIGNING_KEY` | webhooks | - (sekret) | Klucz podpisu dostaw, min. 32 znaki. Tylko przez ENV/secret poza repo; bez niego nie można podpisywać dostaw. |
| (scheduler webhooków) | webhooks | - | Przy `ACOS_WEBHOOKS_ENABLED=1` core co 15 s woła `runDue` (limit 50 dostaw): tylko tryb `live`, tylko aktywne (zatwierdzone) subskrypcje, backoff wykładniczy (30 s do 1 h), 6 prób, potem DLQ (`dead`). Claim atomowy (`FOR UPDATE SKIP LOCKED` + leasing 5 min w `next_attempt_at`), więc równoległe instancje nie wysyłają podwójnie; po awarii w trakcie wysyłki dostawa wraca po leasingu (at-least-once, odbiorca deduplikuje po `x-acos-delivery-id`). Wysyłka: DNS rozwiązywany i każdy adres walidowany (prywatne, loopback, metadata, CGNAT blokowane), połączenie przypięte do adresu, brak przekierowań. |
| `AI_HR_ENABLED` | ai-hr | `0` | `1` włącza AI HR (wywiad SIPOC, szkic roli, zatrudnienie po zatwierdzeniu). |
| `AI_HR_CUSTOM_ROLE_ENABLED` | ai-hr | `0` | `1` (przy `AI_HR_ENABLED=1`) włącza zatrudnianie własnej roli: człowiek opisuje funkcję, agent HR proponuje projekt persony (draft do akceptacji). ADR-0026. |
| `AI_HR_CUSTOM_ROLE_LLM` | ai-hr | `1` | `0` wyłącza LLM i zawsze używa szablonu deterministycznego. Bez dostawców w bramie LLM szablon działa automatycznie. |
| `NODE_ENV` | core, mcp-server | - | Standardowa zmienna Node.js (`production` w obrazach); nie jest flagą ACOS. |

### Nowe flagi modułowe i aliasy

Źródło prawdy: `apps/core/src/module-flags.ts` (ADR-0023). Domyślnie `0`, włącza tylko dokładnie `1` na fladze oficjalnej lub aliasie.

| Flaga | Moduł | Domyślna | Aliasy |
| :--- | :--- | :--- | :--- |
| `CRM_ENABLED` | `crm` | `0` | - |
| `MARKETING_ENABLED` | `marketing` | `0` | - |
| `LEGAL_ENABLED` | `legal` | `0` | - |
| `COLLECTIONS_ENABLED` | `collections` | `0` | - |
| `KNOWLEDGE_MGMT_ENABLED` | `knowledge-mgmt` | `0` | `KM_ENABLED` |
| `INTERNAL_AUDIT_ENABLED` | `internal-audit` | `0` | `AUDIT_ENABLED` |
| `BHP_ENABLED` | `bhp-esg` | `0` | `BHP_ESG_ENABLED` |
| `INVESTOR_RELATIONS_ENABLED` | `investor-relations` | `0` | `IR_ENABLED` |
| `PR_ENABLED` | `pr-comms` | `0` | `PR_COMMS_ENABLED` |
| `RND_ENABLED` | `r-and-d` | `0` | `R_AND_D_ENABLED` |
| `INDUSTRY_ENABLED` | `industry` | `0` | - |
| `SMALL_TEAM_ENABLED` | `small-team` | `0` | - |

## Flagi konektorów IN/OUT

Źródło prawdy: `apps/core/src/module-flags.ts` (`CONNECTOR_FLAGS`) i manifesty pakietów `packages/connectors/*`. Wszystkie domyślnie `0`; włącza tylko dokładnie `1`. Konektory są zbudowane wg dokumentacji dostawców i niezweryfikowane na żywo; tryb `execute` wymaga bramki zatwierdzenia i `decisionRef`. `ACOS_WEBHOOKS_IN_ENABLED` włącza trasy webhooków przychodzących (K2), potrzebne m.in. do raportów doręczeń SMS i płatności.

| Flaga | Konektor | Kierunek | Domyślna | Dokumentacja |
| :--- | :--- | :--- | :--- | :--- |
| `ACOS_WEBHOOKS_IN_ENABLED` | webhooks-in | IN | `0` | `docs/connectors/webhooks-in.md` |
| `ACOS_BANK_DRAFT_ENABLED` | `bank-draft` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/bank-exec.md` |
| `ACOS_BANK_EXEC_ENABLED` | `bank-exec` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/bank-exec.md` |
| `ACOS_BANK_STATEMENTS_ENABLED` | `bank-statements` | IN (odczyt) | `0` | `docs/connectors/bank-statements.md` |
| `ACOS_CALENDAR_ENABLED` | `calendar` | IN i OUT | `0` | `docs/connectors/calendar.md` |
| `ACOS_CARRIER_DHLUPS_ENABLED` | `carrier-dhl-ups` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/carrier-dhl-ups.md` |
| `ACOS_CARRIER_DPDGLS_ENABLED` | `carrier-dpd-gls` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/carrier-dpd-gls.md` |
| `ACOS_CARRIER_INPOST_ENABLED` | `carrier-inpost` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/carrier-inpost.md` |
| `ACOS_CRM_SAAS_ENABLED` | `crm-saas` | IN i OUT | `0` | `docs/connectors/crm-saas.md` |
| `ACOS_EDEKLARACJE_ENABLED` | `edeklaracje` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/edeklaracje.md` |
| `ACOS_ERP_EXTRA_ENABLED` | `erp-extra` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/erp-extra.md` |
| `ACOS_ERP_READ_ENABLED` | `erp-read` | IN (odczyt) | `0` | `docs/connectors/erp-read.md` |
| `ACOS_ESIGN_ENABLED` | `esign` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/esign.md` |
| `ACOS_GUS_ENABLED` | `gus` | IN (odczyt) | `0` | `docs/connectors/gus.md` |
| `ACOS_HELPDESK_SAAS_ENABLED` | `helpdesk-saas` | IN i OUT | `0` | `docs/connectors/helpdesk-saas.md` |
| `ACOS_IMAP_IN_ENABLED` | `imap-in` | IN (odczyt) | `0` | `docs/connectors/imap-in.md` |
| `ACOS_JPK_ENABLED` | `jpk` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/jpk.md` |
| `ACOS_KSEF_WRITE_ENABLED` | `ksef-write` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/ksef-write.md` |
| `ACOS_MESSENGERS_ENABLED` | `messengers` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/messengers.md` |
| `ACOS_PAYMENTS_PL_ENABLED` | `payments-pl` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/payments-pl.md` |
| `ACOS_PAYMENTS_STRIPE_ENABLED` | `payments-stripe` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/payments-stripe.md` |
| `ACOS_PUBLISH_ENABLED` | `publish` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/publish.md` |
| `ACOS_REGISTRIES_ENABLED` | `registries` | IN i OUT | `0` | `docs/connectors/registries.md` |
| `ACOS_SHOP_MARKET_ENABLED` | `shop-market` | IN i OUT | `0` | `docs/connectors/shop-market.md` |
| `ACOS_SHOP_OSS_ENABLED` | `shop-oss` | IN i OUT | `0` | `docs/connectors/shop-oss.md` |
| `ACOS_SMS_GATEWAY_ENABLED` | `sms-gateway` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/sms-gateway.md` |
| `ACOS_STORAGE_EXT_ENABLED` | `storage-ext` | IN i OUT | `0` | `docs/connectors/storage-ext.md` |
| `ACOS_VIES_ENABLED` | `vies` | IN (odczyt) | `0` | `docs/connectors/vies.md` |
| `ACOS_WHITELIST_ENABLED` | `whitelist` | IN (odczyt) | `0` | `docs/connectors/whitelist.md` |
| `ACOS_ZUS_ENABLED` | `zus` | IN (odczyt) | `0` | `docs/connectors/zus.md` |
| `ACOS_CARRIER_ENABLED` | `carrier` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/carrier.md` |
| `ACOS_EMAIL_OUT_ENABLED` | `email-out` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/email-out.md` |
| `ACOS_KSEF_READ_ENABLED` | `ksef-read` | IN (odczyt) | `0` | `docs/connectors/ksef-read.md` |
| `ACOS_PO_WZ_IMPORT_ENABLED` | `po-wz-import` | IN (odczyt) | `0` | `docs/connectors/po-wz-import.md` |
| `ACOS_SAAS_ENABLED` | `saas` | OUT (szkic, execute za bramką) | `0` | `docs/connectors/saas.md` |

Trasy DLR bramki SMS (K20) rejestrują się tylko przy `ACOS_WEBHOOKS_IN_ENABLED=1` i `ACOS_SMS_GATEWAY_ENABLED=1`; każda trasa wymaga własnych zmiennych:

| Zmienna | Znaczenie |
|---|---|
| `ACOS_SMSAPI_DLR_SECRET` | sekret, z którego wyprowadzany jest token `k` w `notify_url` SMSAPI (trasa `sms-smsapi`); pusty = trasa wyłączona |
| `ACOS_TWILIO_AUTH_TOKEN` | token do weryfikacji podpisu Twilio (trasa `sms-twilio`); wartość tajna |
| `ACOS_TWILIO_DLR_URL` | dokładny publiczny URL callbacku Twilio użyty w podpisie; trasa działa tylko przy obu zmiennych Twilio |

## `ACOS_BANK_EXEC_ENABLED`

Domyślnie wyłączona (alias historyczny `BANK_EXEC_ENABLED`). Po włączeniu core podłącza `PaymentExecHandler` z adapterem `@acos/connector-bank-exec` wyłącznie w trybie draft: płatność po zatwierdzeniu człowieka (cztery oczy, limity, cisza nocna, kill-switch) zostaje `pending`, bez realnego przelewu. Realne wykonanie wymaga osobnej decyzji właściciela i nowego adaptera.

## Pula agenta serwisowego: kill switch i ograniczenia (P1-F)

- Kill switch `scope='agent'` na identyfikatorze logicznego agenta (`payload.assigned_agent_id`) zatrzymuje także zadania w puli: `PgTaskStore.claimNext` nie pobiera zadań takiego agenta. Zadanie już `running` kończy bieżący krok (jak dotąd, kontrola przed krokami po stronie workera dotyczy id agenta serwisowego).
- Odroczone: tworzenie zadań kroków po `approval` dopiero po decyzji bramki (konsument decyzji inboxu/silnik DAG) oraz osobne wpisy `ai_systems` per logiczny agent z właściwą klasą ryzyka. Do tego czasu obowiązuje allowlista powyżej.

## Kopia off-site i bloby (P1-E)

`backup-offsite.sh` wysyła `blobs-<data>.tar.age` (archiwum lustra szyfrowane age) z sumami i rejestrem blobów; `restore-drill.sh` z off-site przy `REQUIRE_BLOBS=1` pobiera je, sprawdza sumy i przekazuje do `restore-test.sh` (brak blobów = kod 7). `install.sh` dopisuje brakujące `REQUIRE_BLOBS`/`BLOBS_*` do istniejącego `backup.env` bez zmiany wartości operatora.
