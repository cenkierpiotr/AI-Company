# Runbook: metryki, alerty, DLQ intencji, proxy, pierwszy administrator

Zrodlo: audyt CTO 2026-12-07 (P0-2, P0-3, P1-2, P1-3, P1-5). Dokument opisuje stan po zadaniu B.

## 1. Pierwszy administrator (bootstrap)

Swiezy stos nie ma zadnego konta. Konto tworzy CLI rdzenia (idempotentne: gdy istnieje aktywny admin, nic nie robi).

    # przy instalacji (install.sh): ADMIN_LOGIN=szef bash infra/install/install.sh ...
    # recznie, w kontenerze core:
    docker compose exec -T -e ACOS_BOOTSTRAP_ADMIN_LOGIN=szef core node dist/bootstrap/admin-cli.js

- Haslo: bez `ACOS_BOOTSTRAP_ADMIN_PASSWORD_FILE` generowane losowo i wypisane raz na stdout (nie jest zapisywane jawnie). Z plikiem (Docker secret w kontenerze): minimum 12 znakow.
- Hasla nie trzymaj w repo ani w `.env`; po pierwszym logowaniu zmien je w UI.
- Blokada doradcza w bazie chroni przed dwoma rownoleglymi bootstrapami. Wpis audytu: `auth.bootstrap_admin_created` (w tej samej transakcji).
- Login zajety przez konto bez roli admin: blad (wybierz inny login). Brak jednorazowego endpointu HTTP (swiadomie: mniejsza powierzchnia ataku).

## 2. Metryki Prometheus

`GET /metrics` istnieje tylko gdy ustawiono `ACOS_METRICS_TOKEN` (Bearer). `install.sh` generuje token (`secrets/metrics_token`) i wpisuje go do `.env`. Wystawiane serie:

- `acos_http_requests_total{method,route,status}`: licznik, `route` to szablon trasy (bez identyfikatorow), `status` to klasa (2xx...).
- `acos_http_request_duration_seconds_*`: histogram per metoda i trasa.
- `acos_intent_dlq_total{reason}`, `acos_intent_dlq_errors_total`: DLQ intencji.
- `acos_process_uptime_seconds`, `acos_process_resident_memory_bytes`.
- oraz dotychczasowe metryki integracji (KSeF, ERP) i telefonii.

Przykladowy scrape config (token w pliku, nie w konfiguracji):

    scrape_configs:
      - job_name: acos-core
        metrics_path: /metrics
        scheme: http
        authorization:
          type: Bearer
          credentials_file: /etc/prometheus/secrets/acos_metrics_token
        static_configs:
          - targets: ["core:3000"]
    rule_files:
      - /etc/prometheus/rules/*.yml   # infra/prometheus/rules/acos-core.yml, acos-integrations.yml

Gotowy stack: profil Compose `monitoring` (`MONITORING=on` w `install.sh` albo `--profile monitoring`) uruchamia Prometheusa (`infra/prometheus/prometheus.yml`, reguly z `infra/prometheus/rules`, token z `ACOS_METRICS_TOKEN_FILE`), blackbox_exporter (job `acos-healthz`), node_exporter z textfile collectorem (`NODE_TEXTFILE_DIR`, metryki kopii) i exporter NATS (job `nats`). UI: `http://127.0.0.1:${PROMETHEUS_PORT:-9090}`. Alertmanager nie jest dolaczony (dodaj sekcje `alerting` w `prometheus.yml`).

Port 3000 obsluguje tez UI: nie wystawiaj `/metrics` publicznie (proxy powinno blokowac te sciezke z internetu).

## 3. Alerty (infra/prometheus/rules/acos-core.yml, grupa acos-core-metrics)

| Alert | Znaczenie | Reakcja |
|---|---|---|
| IntentDeadLettered | intencja trafila do DLQ | zobacz sekcje 4, ustal przyczyne, odtworz |
| IntentDlqForwardFailed | nie udalo sie zapisac do DLQ | pilne: wiadomosc moze zniknac po retencji strumienia INTENT (7 dni), odczytaj ja recznie |
| CoreHigh5xxRatioInternal | ponad 5% odpowiedzi 5xx przez 10 min | logi core, `correlation_id` z odpowiedzi |
| CoreHighLatencyP95 | p95 powyzej 2,5 s przez 15 min | obciazenie, pula PG (5 polaczen), Presidio |

Alerty `CoreDown`, `BackupMetricMissing` itd. dzialaja po dodaniu jobu `acos-core` powyzej.

## 4. DLQ intencji NATS

Konsument `policy-engine` (strumien INTENT) ma `max_deliver: 5`. Rdzen nasluchuje advisory `$JS.EVENT.ADVISORY.CONSUMER.MAX_DELIVERIES.INTENT.policy-engine` oraz `MSG_TERMINATED` z powodem `max-redeliveries`, odczytuje oryginal po `stream_seq` i publikuje do `dlq.intent` (strumien DLQ, retencja 90 dni) z deduplikacja `Nats-Msg-Id`. Zapisuje tez wpis audytu `policy.intent_dead_lettered` (tylko metadane) i zwieksza `acos_intent_dlq_total`.

Podglad i odtworzenie:

    nats stream view DLQ --subject 'dlq.>'
    # ponowne wyslanie: opublikuj pole `original` na `original_subject`

Wylacznik: `ACOS_INTENT_DLQ=0`. Pole `original_missing=true` oznacza, ze retencja usunela wiadomosc zanim advisory zostalo obsluzone.

## 5. Reverse proxy i ACOS_TRUST_PROXY

Za proxy bez `ACOS_TRUST_PROXY` wszyscy klienci maja ten sam klucz limitu (adres proxy), wiec 30 prob logowania na minute dotyczy calej firmy. Ustaw liste adresow/CIDR proxy, np. `ACOS_TRUST_PROXY=172.18.0.0/16`. `true` ufa kazdemu (tylko gdy rdzen jest osiagalny wylacznie przez proxy), liczba hopow jest odrzucana. W produkcji start zapisuje ostrzezenie gdy zmienna jest pusta (wyciszenie, gdy rdzen stoi bez proxy: `ACOS_BEHIND_PROXY=0`). Proxy musi nadpisywac `X-Forwarded-For` (nie dopisywac wartosci od klienta).

## 6. SSRF: sprawdzanie DNS

- Webhooki wychodzace i telefonia: rozwiazanie DNS, walidacja kazdego adresu, pinowanie polaczenia (juz wczesniej).
- Import ERP: `ACOS_ERP_SSRF_DNS_CHECK=1` wlacza ten sam mechanizm (domyslnie wylaczone, bo ERP on-premise bywa w sieci prywatnej). Prywatne zakresy dopuszcza `ACOS_ERP_ALLOW_PRIVATE=1`. Przekierowania nie sa podazane.
- Poza zakresem: klient Omniusa (celowo adres sieci VPN, konfigurowany przez operatora) i dostawcy LLM (adresy z konfiguracji operatora).

## Alertmanager i powiadomienia mailowe

Profil `monitoring` zawiera Alertmanagera (`127.0.0.1:9093`). Konfiguracje renderuje `infra/ops/render-alertmanager.sh` z szablonu `infra/prometheus/alertmanager.yml.tmpl`: odbiorca i serwer SMTP z przelacznika `alert_email` (tabela `feature_settings`, domyslnie OFF), wynik np. `/srv/acos/prod/alertmanager.yml` wskazany przez `ALERTMANAGER_CONFIG` w `compose.env`. Wysylka maila wymaga konta SMTP: haslo (np. haslo aplikacji Gmail) w pliku wskazanym przez `ACOS_ALERT_SMTP_PASS_FILE`, `SMTP_HOST` domyslnie `smtp.gmail.com:587`. Bez hasla alerty widac w UI Prometheusa i Alertmanagera, ale mail nie wyjdzie.
Pliki `.prom` textfile collectora musza byc czytelne dla node_exportera (katalog 755, pliki 644); skrypty ustawiaja to same.

### Przelacznik alert_email (feature_settings)

Alerty mailowe sa opcjonalne i domyslnie WYLACZONE. Admin wlacza je w panelu `Ustawienia > Przelaczniki` (`alert_email`, pola: adres odbiorcy i `smtp_host`) albo przez `PUT /api/settings/features/alert_email` (zmiana audytowana jako `settings.feature.changed`).

- `render-alertmanager.sh` czyta stan z bazy przez `PSQL_CMD` (jak `killswitch-metric.sh`): `PSQL_CMD="docker exec acos-prod-postgres-1 psql -U acos -d acos -Atc" infra/ops/render-alertmanager.sh /srv/acos/prod/alertmanager.yml`.
- OFF albo brak wiersza: renderowana jest konfiguracja z odbiorca `null` (bez e-mail i bez sekcji SMTP). Alerty widac w UI Prometheusa i Alertmanagera.
- ON: adres i `smtp_host` z konfiguracji (walidowane po stronie API i skryptu; `smtp_host` domyslnie `smtp.gmail.com:587`). Haslo SMTP nadal w pliku z `ACOS_ALERT_SMTP_PASS_FILE`.
- Po zmianie przelacznika wyrenderuj plik ponownie i przeladuj Alertmanagera (`docker compose restart alertmanager`); skrypt nie dziala sam. Blad zapytania do bazy konczy skrypt bledem i zostawia stary plik.
- Bez `PSQL_CMD` (tryb reczny): wlaczone tylko przy `ALERT_EMAIL_ENABLED=1` z `ALERT_EMAIL` (opcjonalnie `SMTP_HOST`); `ALERT_EMAIL` sam juz nie wystarcza.
- `infra/ops/feature-setting.sh KLUCZ` (z `PSQL_CMD`) wypisuje `on`/`off` dla dowolnego przelacznika, np. `offsite_backup` (informacyjny, skrypty ops moga go sprawdzac).
