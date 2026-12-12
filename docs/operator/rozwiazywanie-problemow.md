# Rozwiązywanie problemów ACOS

Nazwy zmiennych: [zmienne-srodowiskowe.md](zmienne-srodowiskowe.md). Integracje: [checklista-integracji.md](checklista-integracji.md).

## Core, sieć, logowanie

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| Core nie startuje: `Brak zmiennej X` (`POSTGRES_HOST`, `POSTGRES_USER`, `POSTGRES_DB`, `POSTGRES_PASSWORD_FILE`, `NATS_URL`, `NATS_TOKEN_FILE`, `SECRETS_FILE`, `SECRETS_AGE_RECIPIENT`, `SECRETS_AGE_KEY_FILE`) | Brak zmiennej lub nieczytelny plik `*_FILE`. | Uzupełnij zmienną; pliki `*_FILE` muszą istnieć i być czytelne dla procesu. |
| `ACOS_TRUST_PROXY: podaj liste adresow/CIDR proxy, true lub 0` | Wpisano liczbę hopów. | Podaj adresy/CIDR proxy, `true` albo `0`. |
| Za proxy widać złe IP klientów | Brak zaufania do proxy. | Ustaw `ACOS_TRUST_PROXY` na adresy proxy. |
| Logowanie nie działa po HTTP | Cookie `__Host-` ma flagę `Secure`. | Terminuj TLS na reverse proxy; `ACOS_INSECURE_COOKIES=1` tylko lokalnie. |

## Agent-worker

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| `Brak zmiennej AGENT_ID` lub `CORE_URL` | Zmienna nie ustawiona (w compose `AGENT_ID` jest wymagany w `.env`). | Ustaw UUID agenta i adres core. |
| Healthcheck pada | `/tmp/heartbeat` starszy niż 30 s. | Sprawdź `docker compose -p acos-<nazwa> logs agent-worker`, zrestartuj kontener. |
| Brak połączenia z core po http | Http wewnątrz sieci docker wymaga zgody. | `ACOS_ALLOW_HTTP_INTERNAL=1` (do czasu mTLS). |

Szczegóły architektury: [ADR-0017](../adr/0017-ksef-export-scheduler.md) (eksport KSeF), [ADR-0018](../adr/0018-erp-import-pipeline.md) (import ERP), [ADR-0019](../adr/0019-telephony-modes-hmac-metrics.md) (telefonia).

## Poczta i telefonia

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| Poczta nie wychodzi | Domyślnie `draft`. | `MAIL_MODE=smtp`, poprawny `MAIL_REAL_DECISION_REF` (`^[A-Za-z0-9._:-]{1,128}$`), `SMTP_HOST`, `SMTP_FROM`. |
| Telefonia nic nie wysyła | Tryb `fake`; `live` bez allowlisty cicho wraca do `fake`. | `ACOS_TELEPHONY_MODE=live` i niepusta `ACOS_TELEPHONY_ALLOWED_HOSTS`. |
| Jasmin ponawia callbacki | Odbiorca nie zwraca potwierdzenia. | Odpowiedz `200` z body `ACK/Jasmin`. |
| ARI `409` | Kanał o danym id już istnieje. | Użyj unikalnego id. |
| ARI `400` | Zły zestaw parametrów. | Sprawdź parametry żądania. |
| Jasmin `412` | Brak trasy (`No route found`). | Skonfiguruj routing w Jasmin. |

## KSeF i ERP

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| `KSEF_ENV musi byc test, demo albo prod` | Zła wartość. | Popraw `KSEF_ENV`. |
| `KSEF_CONTEXT_NIP musi miec 10 cyfr` | Zły NIP. | Podaj 10 cyfr. |
| `brak KSEF_TOKEN` | Brak lub krótszy niż 8 znaków. | Ustaw `KSEF_TOKEN`. |
| `host poza domena ksef.mf.gov.pl` / `KSeF wymaga https` | Zły `KSEF_BASE_URL`. | Użyj https i domeny `*.ksef.mf.gov.pl` albo usuń zmienną. |
| `429 RATE_LIMITED` | Limit (metadane 20/h). | Odczekaj `Retry-After`, ogranicz częstotliwość. |
| Zakres dat odrzucony | Ponad 100 dni. | Dziel na krótsze przedziały. |
| `isTruncated` (błąd) | Wynik ponad 10 000. | Zawęź zakres. |
| Nagrywanie KSeF odmawia | `KSEF_ENV` inne niż `test`/`demo`. | Ustaw `test` lub `demo`. |
| `niepoprawna konfiguracja ERP (provider=...)` | Brak `ERP_FAKTUROWNIA_SUBDOMAIN` lub `ERP_IFIRMA_USER`. | Uzupełnij zmienną dostawcy. |
| `brak zmiennej ERP_...` | Brak tokena/klucza. | Ustaw wymaganą zmienną. |
| iFirma: `listPurchaseOrders` zgłasza błąd | API nie ma listy wydatków. | Ograniczenie dostawcy; nie używać PO z iFirma. |
| wFirma: błąd z kodem (`AUTH`, `TOTAL REQUESTS LIMIT EXCEEDED`) | Uwierzytelnienie lub limit. | Sprawdź klucze; przy limicie odczekaj. |

## Dane, KB, LLM, MCP

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| Dokumenty znikają po restarcie | Niekompletne `MINIO_*` (magazyn w pamięci). | Ustaw `MINIO_ENDPOINT`, `MINIO_ACCESS_KEY`, `MINIO_SECRET_KEY`, `MINIO_BUCKET`. Usługa MinIO jest w profilu compose `docs`. |
| Skrzynka znika po restarcie | Brak `DATABASE_URL`. | Ustaw `DATABASE_URL`. |
| KB bez wyszukiwania semantycznego | Brak jednej z dwóch zmiennych. | Ustaw `KB_EMBEDDER_URL` i `KB_EMBEDDER_MODEL`. |
| Regresja LLM wyłączona | Brak `REGRESSION_LLM_URL`. | Ustaw; dla http dodaj `REGRESSION_LLM_ALLOW_HTTP=1` (tylko dev); host musi być w `REGRESSION_LLM_ALLOWED_HOSTS`. |
| Nieoczekiwane limity LLM | Niepoprawne `LLM_BUDGET_*` są ignorowane (domyślnie 50 PLN/dzień, 1000 PLN/miesiąc); `LLM_DAILY_LIMIT_PER_AGENT` = 1000. | Popraw wartości (liczby dodatnie). |
| MCP nie startuje (`McpHttpConfigError`) | Brak wymaganych plików lub sekretu. | Zawsze `ACOS_MCP_TLS_CERT_FILE` i `ACOS_MCP_TLS_KEY_FILE`; `mtls`/`either` wymaga `ACOS_MCP_TLS_CA_FILE`; `token`/`either` wymaga `ACOS_MCP_TOKEN_SECRET` (min. 32 znaki). |
| Kotwica audytu nie działa | `AUDIT_WORM_DIR` nie ustawiony lub niezapisywalny. | Zob. `docs/runbooks/audit-anchor.md`. |

## Instalacja, aktualizacja, staging

| Objaw | Przyczyna | Co zrobić |
| :--- | :--- | :--- |
| Instalator: `INSTANCE_NAME niepoprawna` | Nazwa poza `^[a-z][a-z0-9-]{1,30}$`. | Popraw nazwę. |
| Instalator: `APP_PORT niepoprawny` | Poza zakresem 1024-65535. | Wybierz inny port. |
| Instalator: `brak wymaganych narzedzi` | Brak `age-keygen`, `jq` lub `openssl`. | Doinstaluj. |
| Aktualizacja kończy się kodem 1 | Błąd; skrypt wrócił do poprzedniego commita. | Sprawdź logi; jeśli migracja zmieniła schemat, przywróć dane (`docs/runbooks/backup-restore.md`). |
| `staging-up` kod 75 | Cisza nocna 19:00-06:55. | Ponów w dzień. |
| `staging-up` kod 76 | Load powyżej 4.0. | Poczekaj na spadek obciążenia. |
| `staging-up` kod 77 | Inny proces trzyma flock. | Poczekaj na zakończenie. |

## Gdzie szukać logów

```bash
docker compose -p acos-<nazwa> logs core
docker compose -p acos-<nazwa> logs agent-worker
```

Logi agent-workera redagują tokeny i hasła.

## Kiedy eskalować

- Problem trwa mimo poprawnej konfiguracji zmiennych, certyfikatów i plików `*_FILE`.
- Aktualizacja zakończyła się rollbackiem, a dane wymagają odtworzenia z kopii.
- Powtarzające się błędy limitów lub uprawnień dostawców (KSeF `429`, wFirma `AUTH`) wymagające interwencji właściciela konta.
- Agent-worker wielokrotnie traci heartbeat mimo sprawnego core.
