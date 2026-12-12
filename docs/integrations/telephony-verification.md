# Weryfikacja integracji telefonii z oficjalną dokumentacją

Data: 2026-12-02. Zakres: `apps/core/src/channels/telephony` (adaptery i `security.ts`). Domyślny tryb pozostaje `draft`/`fake`; tryb live wymaga jawnej decyzji i allowlisty hostów.

Legenda stanu: zgodne (kod już odpowiadał dokumentacji), poprawione (kod zmieniony w tym PR), niezweryfikowane (brak potwierdzenia w pobranej dokumentacji).

| System | Element | Źródło URL | Stan |
|---|---|---|---|
| Asterisk ARI | `POST /ari/channels`, wymagany `endpoint`, JSON body, odpowiedź 200 z kanałem (`id`) | https://docs.asterisk.org/Latest_API/API_Documentation/Asterisk_REST_Interface/Channels_REST_API/ | zgodne |
| Asterisk ARI | `app`/`appArgs` wykluczają się z `extension`/`context`/`priority`/`label` (kod wysyłał oba, ARI zwraca 400) | j.w. | poprawione (wysyłamy jedno albo drugie; bez `app` wymagane extension+context) |
| Asterisk ARI | `timeout` (domyślnie 30), `callerId`, `variables` w body | j.w. | zgodne |
| Asterisk ARI | kody błędów originate: 400 (parametry), 409 (kanał o danym id istnieje) | j.w. | poprawione (409 mapowane na `provider_rejected`) |
| Asterisk ARI | `DELETE /channels/{id}` (hangup), 404 gdy brak kanału | j.w. | zgodne |
| Asterisk ARI | `GET /channels/{id}`: 404 jako koniec rozmowy | j.w. | niezweryfikowane (doc podaje tylko 404 "Channel not found") |
| Asterisk ARI | zdarzenie `StasisStart`: kanał wszedł do aplikacji po odebraniu, więc to `answered`, a nie `ringing` | https://docs.asterisk.org/Latest_API/API_Documentation/Asterisk_REST_Interface/Asterisk_REST_Data_Models/ | poprawione |
| Asterisk ARI | `ChannelStateChange`: stany kanału Ring/Ringing/Up | j.w. | poprawione (Ringing i Ring jako `ringing`, Up jako `answered`) |
| Asterisk ARI | `ChannelDestroyed` z `cause` i `cause_txt` jako koniec | j.w. | zgodne |
| Asterisk ARI | `ChannelHangupRequest` (pola cause, soft) | j.w. | zgodne (celowo ignorowane, finał niesie `ChannelDestroyed`, unikamy podwójnego `ended`) |
| Asterisk ARI | Uwierzytelnienie WebSocket `GET /ari/events?app=<nazwa>[&subscribeAll=true]&api_key=<user>:<pass>` albo naglowek Basic (`app` obowiazkowe, wiele po przecinku); REST: Basic | https://docs.asterisk.org/Configuration/Interfaces/Asterisk-REST-Interface-ARI/Getting-Started-with-ARI/ ; https://docs.asterisk.org/Latest_API/API_Documentation/Asterisk_REST_Interface/Events_REST_API/ | zgodne (Basic w REST; WebSocket poza zakresem adaptera, zdarzenia przez webhook-bridge; wg doc ARI zaleca TLS/WSS, a `api_key` w URL trafia do logow, wiec uzywac naglowka Basic)
| FreeSWITCH | mod_xml_rpc: `GET /api/<cmd>[?<args>]`, odpowiedź text/plain, Basic auth (auth-realm/user/pass) | https://developer.signalwire.com/freeswitch/module-reference/xml-interfaces/mod_xml_rpc/ | zgodne |
| FreeSWITCH | składnia `originate <call_url> <exten>\|&<app>(<args>)`, `uuid_kill <uuid> [cause]`, `uuid_exists <uuid>` | https://developer.signalwire.com/freeswitch/reference/cli-and-api/ | zgodne |
| FreeSWITCH | format odpowiedzi: originate sukces `+OK <uuid>`, blad `-ERR <CAUSE>`; `uuid_exists` zwraca `true`/`false`; `uuid_kill` zwraca `+OK` albo `-ERR No such channel!` | zrodlo FreeSWITCH `src/mod/applications/mod_commands/mod_commands.c` (originate_function, uuid_exists_function, kill_function); strony docs developer.signalwire.com sa SPA bez tresci dla curl | zgodne (kod parsuje `+OK <uuid>`; `-ERR` mapowane na `provider_rejected`)
| FreeSWITCH | zdarzenia CHANNEL_PROGRESS (ringing), CHANNEL_PROGRESS_MEDIA (early media), CHANNEL_ANSWER, CHANNEL_HANGUP_COMPLETE (Unique-ID, Hangup-Cause) | https://developer.signalwire.com/freeswitch/programming/events-catalog/ | poprawione (dodano CHANNEL_PROGRESS_MEDIA jako `ringing`; reszta zgodna; doc zaleca HANGUP_COMPLETE do CDR) |
| FreeSWITCH | mod_event_socket (ESL): ścieżka wstrzykiwanego klienta `api` | https://developer.signalwire.com/freeswitch/module-reference/event-handlers/mod_event_socket/ | niezweryfikowane (ESL nie jest implementowany w kodzie, tylko interfejs `EslClient`) |
| Jasmin | `POST/GET /send`, parametry username, password, to, from, content, dlr, dlr-url, dlr-level (1,2,3), dlr-method | https://docs.jasminsms.com/en/latest/apis/http/index.html | zgodne |
| Jasmin | `dlr-url` obowiązkowy gdy `dlr=yes` (inaczej dlr=no), więc nie wysyłamy `dlr*` bez `dlrUrl` | j.w. | poprawione |
| Jasmin | odpowiedź `Success "<id>"` (200); błędy: 400 walidacja, 403 uwierzytelnienie/autoryzacja, 412 `No route found`, 500 | j.w. | poprawione (412 mapowane na `provider_rejected`; 403 i 400 jak wcześniej) |
| Jasmin | callback DLR: pola id, message_status, level, id_smsc, err, subdate, donedate | j.w. | zgodne |
| Jasmin | level 1: `message_status` to ESME_* (ESME_ROK = przyjęte przez SMS-C, nie dostarczone) | j.w. | poprawione (ESME_ROK to `queued`, inne ESME_* to `failed` z kodem) |
| Jasmin | level 2/3: wartości stat SMPP (DELIVRD, UNDELIV, REJECTD, EXPIRED, DELETED, UNKNOWN, ACCEPTD, ENROUTE) | j.w. | niezweryfikowane (doc podaje tylko "ESME_*" w przykładach; mapowanie wg specyfikacji SMPP 3.4, zachowawcze) |
| Jasmin | odbiorca DLR i MO musi odpowiedzieć 200 z body dokładnie `ACK/Jasmin`, inaczej ponowienia (max_retries 3) | j.w. | poprawione (trasa callbacku odpowiada 200 `ACK/Jasmin` dla parsera z `callbackAckBody`) |
| Jasmin | callback MO: id, from, to, content, origin-connector | j.w. | zgodne |
| Jasmin | `/balance` i `/rate` (GET/POST) | j.w. | niezweryfikowane (nie używane przez adapter, parametry nie sprawdzone szczegółowo) |
| Jasmin | uwierzytelnienie callbacku: Jasmin nie podpisuje callbackow ani nie pozwala dodac wlasnych naglowkow, wiec token HMAC-SHA256(sekret, `jasmin-dlr.<kanal>`) jest dopisywany do `dlr-url` jako `?t=` (bez proxy); trasa weryfikuje `timingSafeEqual` | https://docs.jasminsms.com/en/latest/apis/http/index.html (dlr-url dowolny adres) | poprawione (`dlr*` wysylane tylko gdy skonfigurowano sekret `ACOS_TELEPHONY_WEBHOOK_SECRET_SMS_JASMIN`; ograniczenie: token staly, bez ochrony replay, wymaga TLS; callback jest idempotentny; niezweryfikowane na zywym Jasmin, czy zachowuje query w dlr-url)
| Generic HTTP | HMAC-SHA256 nad `timestamp.body`, hex, porównanie `timingSafeEqual` po sprawdzeniu długości, okno czasu 300 s | https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries ; https://stripe.com/docs/webhooks#verify-manually | zgodne (przychodzące, `verifyWebhook`) |
| Generic HTTP | podpis wychodzący obejmował tylko body, bez znacznika czasu (brak ochrony przed replay) | j.w. | poprawione (z zegarem: nagłówki `X-Timestamp` i `X-Signature` nad `timestamp.body`; bez zegara tryb zgodności) |
| Generic HTTP | brak pamięci nonce/identyfikatora dostawy (replay możliwy w oknie tolerancji) | j.w. | niezweryfikowane (świadome ograniczenie: idempotencja po stronie ujścia zdarzeń) |

## Uwagi

- Dokumentacja pobrana 2026-12-02 (curl). Strony docs.jasminsms.com/en/latest/apis/ja-http i stare adresy FreeSWITCH zwracają 404 lub przekierowanie, używane są adresy podane w tabeli.
- WebFetch/WebSearch były niedostępne, dlatego treść stron czytano z surowego HTML.
- Wave 30 (G-02): ponowna weryfikacja ARI/FreeSWITCH/Jasmin, curl 2026-12-02.
- Wszystko oznaczone "niezweryfikowane" wymaga testu na żywo przed włączeniem trybu live.
