# Runbook: telefonia i SMS (kanaly sip-*, sms-*)

Zakres: adaptery w `apps/core/src/channels/telephony` (Asterisk ARI, FreeSWITCH, Jasmin, generic-http). Decyzja ADR-0013.

## Tryby
- Domyslnie wszystko `fake` (zero sieci). `live` tylko gdy `ACOS_TELEPHONY_MODE=live` ORAZ niepuste `ACOS_TELEPHONY_ALLOWED_HOSTS` (SSRF). Inaczej draft.
- SSRF (NODE_ENV=production): hosty z zakresow prywatnych (10/8, 172.16/12, 192.168/16, fc00::/7) sa blokowane, chyba ze `ACOS_TELEPHONY_ALLOW_PRIVATE=1` (centrala w sieci prywatnej). Hosty zewnetrzne tylko po https. Loopback i 169.254/16 zawsze zablokowane. Poza produkcja (dev, sandbox compose) bez zmian. CGNAT 100.64.0.0/10 (VPN) jest blokowany zawsze (`ssrf_blocked:cgnat`); sandbox serwera testowego z adresami 100.x wymaga `ACOS_TELEPHONY_ALLOW_CIDRS` (np. `100.64.0.0/10` lub waska podsiec).
- Wysylka zawsze przez dispatcher (zgody, opt-out, kill-switch, approval). Numer nie trafia do draftu ani do metryk.

## Konfiguracja (env, sekrety poza repo)
| Kanal | Zmienne |
|---|---|
| sip-asterisk | `ACOS_ARI_URL`, `ACOS_ARI_APP`, `ACOS_ARI_USER`, `ACOS_ARI_PASS` |
| sip-freeswitch | `ACOS_FS_URL`, `ACOS_FS_USER`, `ACOS_FS_PASS` (mod_xml_rpc); ESL: `ACOS_FS_ESL_ENABLED=1`, `ACOS_FS_ESL_HOST`, `ACOS_FS_ESL_PORT` (8021), `ACOS_FS_ESL_PASS_FILE` albo `ACOS_FS_ESL_PASS`; opcjonalnie TLS: `ACOS_FS_ESL_TLS=1`, `ACOS_FS_ESL_TLS_CA` |
| sms-jasmin | `ACOS_JASMIN_URL`, `ACOS_JASMIN_USER`, `ACOS_JASMIN_PASS`, `ACOS_JASMIN_DLR_URL`, `ACOS_TELEPHONY_WEBHOOK_SECRET_SMS_JASMIN` |
| sms-http | `ACOS_SMS_HTTP_URL`, `ACOS_SMS_HTTP_PATH`, `ACOS_SMS_HTTP_BEARER`, `ACOS_SMS_HTTP_HMAC` |

Sekret webhooka kanalu: `ACOS_TELEPHONY_WEBHOOK_SECRET_<KOD_KANALU>` (wielkie litery, `-` na `_`).

### FreeSWITCH ESL (inbound)
Klient `adapters/freeswitch-esl.ts` jest zaimplementowany wg dokumentacji protokolu (auth/request, `api`, `bgapi` z Job-UUID, ramki po Content-Length, limit odpowiedzi 64 KiB, timeout 5 s, polaczenie na wywolanie, haslo nigdy w logach ani bledach). Domyslnie wylaczony; wymaga trybu live, hosta na `ACOS_TELEPHONY_ALLOWED_HOSTS` i polityki SSRF (`ACOS_TELEPHONY_BLOCK_PRIVATE=1` blokuje takze loopback; host zewnetrzny w produkcji odrzucany, bo ESL jest bez TLS: uzyj loopbacku, tunelu lub sieci prywatnej). Bledna konfiguracja cicho wylacza ESL. TLS (opcjonalny): `ACOS_FS_ESL_TLS=1` przelacza klienta na node:tls z weryfikacja certyfikatu (`rejectUnauthorized` zawsze true, `servername` z hosta); wlasne CA podaje `ACOS_FS_ESL_TLS_CA` (sciezka PEM). Z TLS host zewnetrzny jest dozwolony bez wpisu w `ACOS_TELEPHONY_PLAINTEXT_HOSTS`; walidacja DNS/SSRF (`assertAddress`) dziala bez zmian. FreeSWITCH musi wystawiac ESL przez terminator TLS (np. stunnel lub haproxy), bo mod_event_socket nie obsluguje TLS natywnie. Weryfikacja na zywym FreeSWITCH nadal wymagana. Test: `pnpm exec vitest run apps/core/test/channels/freeswitch-esl.test.ts`.

## Piaskownica
`infra/compose/docker-compose.telephony-sandbox.yml`, profil `telephony-test` (Asterisk, Jasmin z Redis i RabbitMQ). Nasluch tylko 127.0.0.1. Uruchamiac recznie na hoscie testowym, nie w ciszy nocnej (19:00-06:55). Konfiguracje Asteriska (http.conf, ari.conf, pjsip.conf) i tras Jasmin (jcli) przygotowac lokalnie; `ASTERISK_CONF_DIR` wskazuje katalog. Zatrzymanie: `docker compose -f <plik> --profile telephony-test down`.

## Testy
`pnpm exec vitest run apps/core/test/channels/telephony-contract.test.ts` (fake serwery na 127.0.0.1: ARI REST+WebSocket, ESL TCP, Jasmin HTTP+DLR z tokenem HMAC, generic-http). Nie wymaga kontenerow.

## Metryki
Modul `apps/core/src/metrics/telephony-metrics.ts` (`TelephonyMetrics.render()` w formacie Prometheus):
- `telephony_sent_total{channel,provider}`: wysylki przyjete przez dostawce.
- `telephony_send_errors_total{channel,provider,reason}`: bledy wg kodu przyczyny (`provider_rejected`, `provider_unauthorized`, `adapter_error`, ...).
- `telephony_dlr_total{provider,state}`: DLR/statusy (`delivered`, `failed`, `queued`).
- `telephony_call_events_total{provider,type}`: zdarzenia polaczen.

Wpiecie: przekaz `metrics` do `registerTelephonyProduction` (dekoruje adaptery i ujscie zdarzen). Brak etykiet z PII.

## Diagnostyka
- Wzrost `reason=provider_unauthorized`: sprawdz haslo Jasmin/ARI i rotacje sekretow.
- `reason=provider_rejected` z Jasmin (HTTP 412): brak trasy MT w jcli (`mtrouter`).
- `sent` rosnie, a `dlr` nie: Jasmin nie dociera do `ACOS_JASMIN_DLR_URL` (TLS, allowlista, firewall) albo token `?t=` nie pasuje (401 w logach trasy callbacku). Token to HMAC-SHA256(sekret, `jasmin-dlr.<kanal>`); po rotacji sekretu nowe wysylki dostaja nowy token, stare DLR moga dawac 401.
- Blad `ssrf_blocked:*` przy wysylce: host nie przeszedl walidacji. Host spoza listy IP jest rozwiazywany po DNS, KAZDY zwrocony adres (A i AAAA) jest walidowany, a polaczenie przypinane do zwalidowanego IP (ochrona przed DNS rebinding); jeden zly adres odrzuca caly host. `ssrf_blocked:cgnat` = adres 100.64.0.0/10 (VPN), zezwol waskim `ACOS_TELEPHONY_ALLOW_CIDRS`.
- Callback Jasmin musi dostac 200 i body `ACK/Jasmin`, inaczej Jasmin ponawia.
- ARI 409: kanal w nieprawidlowym stanie; ARI 404 przy status = polaczenie zakonczone.
- FreeSWITCH `-ERR <CAUSE>` (NO_ANSWER, USER_BUSY): przyczyna po stronie operatora/abonenta, nie awaria.
- Awaria dostawcy: wlacz kill-switch kanalu, wiadomosci zostaja jako drafty.

## Token DLR w naglowku i logi proxy
Token DLR mozna przekazac naglowkiem `x-acos-dlr-token` (pierwszenstwo przed `?t=`). Jasmin sam nie ustawia naglowkow, wiec robi to reverse proxy (np. nginx: `proxy_set_header X-Acos-Dlr-Token $arg_t;`). Token w `?t=` trafia do access logow proxy: zamaskuj query w logach (np. `$uri` zamiast `$request_uri` w `log_format`), a po zmianie sekretu rotuj token. Dane uwierzytelniajace wychodzace do Jasmin/ARI ida tylko po https (wyjatek: loopback i `ACOS_TELEPHONY_PLAINTEXT_HOSTS`).

## Wylaczenie awaryjne
Kill-switch kanalu (panel/API safety) albo `ACOS_TELEPHONY_MODE=draft` i restart rdzenia.

## Alerty (I-07)
Reguly: `infra/prometheus/rules/acos-integrations.yml`, grupa `acos-telephony`; panel `infra/grafana/dashboards/acos-integrations.json`. Metryki dostepne na `GET /metrics` (Bearer `ACOS_METRICS_TOKEN`, patrz `docs/runbooks/ksef-erp.md`).
- `TelephonySendErrors`: wiecej niz 5 bledow wysylki w 15 min na kanal; reakcja wg sekcji Diagnostyka (`reason`).
- `TelephonySendErrorRatioHigh`: ponad 30% wysylek z bledem w 30 min.
- `TelephonyNoDlr`: SMS wysylane (>5 w 1 h), a `telephony_dlr_total` nie rosnie przez 1 h; patrz punkt o `ACOS_JASMIN_DLR_URL` i tokenie `?t=`.

## Ochrona DLR przed replayem (wave 41 R-02)
Trasa callbacku DLR (`callbackAuth: url-token`) deduplikuje zdarzenia: identyfikator to SHA-256 z kanalu, query (bez `t`) i surowego body; powtorzone zdarzenie w TTL (domyslnie 10 min) dostaje 200 z `duplicate: true` i nie trafia do sinka. Store jest in-memory z limitem 10000 wpisow (najstarsze wypieraja sie pierwsze), wiec po restarcie lub w wielu replikach dedup jest tylko best-effort. Opcjonalny naglowek `x-acos-dlr-timestamp` (sekundy lub ms epoch): poza oknem +/- 5 min odpowiedz 401 `timestamp_out_of_window`; brak naglowka = zachowanie jak dotad. Naglowek nie jest podpisany (token HMAC jest staly per kanal), wiec okno ogranicza jedynie przestarzale powtorki wstawiane przez proxy (np. nginx dodajacy naglowek).

## Przeglad bezpieczenstwa fal 38-41 (S-01, wave 42)
Raport: `docs/reviews/wave38-41-security.md`. Skutki operacyjne: (1) `ACOS_TELEPHONY_ALLOW_CIDRS` przyjmuje wylacznie podsieci w 100.64.0.0/10 (prefix >= 10); inne wpisy sa ignorowane, a 100.100.100.200 wymaga wpisu `/32`. (2) Nieudane przetwarzanie DLR (500) zwalnia id w dedupie, wiec ponowienie od Jasmin zostanie przetworzone. (3) Limiter webhookow kluczuje `req.ip` przed uwierzytelnieniem: za reverse proxy ustaw `trustProxy` oraz nadpisuj `X-Forwarded-For` na proxy, inaczej caly ruch dzieli jeden kubelek i nieuwierzytelniony ruch moze wyczerpac limit kanalu. (4) Detekcja poswiadczen jest liniowa (bez ReDoS) i traktuje naglowek `Cookie` jak poswiadczenie (wymaga https).

Fala 43 (T-02): webhooki HMAC (SIP events, SMS HMAC) sa deduplikowane jak DLR (id = kanal + sygnatura + timestamp + body, TTL 10 min, in-memory; powtorka dostaje 200 `duplicate: true`, blad przetwarzania zwalnia id). Klucz limitera to `req.ip`: za proxy ustaw `ACOS_TRUST_PROXY`, inaczej X-Forwarded-For jest ignorowany. Klient ESL waliduje adres po DNS przy kazdym polaczeniu (metadane, CGNAT, prywatne wg `ssrfPolicyFromEnv`; loopback dozwolony).

Fala 44 (TOCTOU DNS): `createSafeHttpClient` zawsze rozwiązuje host spoza listy literalnych IP (domyślnie `defaultDnsResolver`, `node:dns` lookup all:true), waliduje każdy adres i przypina połączenie do zwalidowanego IP, więc nie ma drugiego rozwiązania DNS między sprawdzeniem a połączeniem. Opcja `unsafeSkipDnsPin: true` jest tylko dla testów z atrapą `fetch` i nie wolno jej ustawiać w kodzie produkcyjnym.
