# ADR-0019: Telefonia SIP/SMS: tryby draft/live, HMAC, DLR, metryki (D-03, H-03)

Status: przyjęty. Data: 2026-12-02.

## Kontekst
- Kod: `apps/core/src/channels/telephony/{wire,from-env,routes,security}.ts`, `apps/core/src/metrics/telephony-metrics.ts`.
- Powiązane: ADR-0010, ADR-0013, `docs/runbooks/telephony.md`.
- Telefonia SIP/SMS wymaga bezpiecznych trybów, ochrony SSRF, uwierzytelnienia webhooków i metryk bez danych osobowych.
- Adaptery: `sip-asterisk` (ARI), `sip-freeswitch`, `sms-jasmin`, `sms-http`; sekrety wyłącznie z env.

## Decyzja
### Tryby
- `ACOS_TELEPHONY_MODE`: tylko jawne `live` włącza wysyłkę; inaczej `draft`.
- `live` wymaga niepustej `ACOS_TELEPHONY_ALLOWED_HOSTS` (host lub host:port); bez niej cicho `draft`.
- W `draft` adaptery działają jako fake (zero sieci), dispatcher ma `live=false`. Wysyłki tylko przez `ChannelDispatcher` (zgodność, approval, kill-switch).
- Wyłączenie: kill-switch kanału lub `ACOS_TELEPHONY_MODE=draft` plus restart.

### SSRF
- Tylko `http` i `https`, bez userinfo, host z allowlisty, blokada loopback i adresów metadanych.
- Redirect ręczny, timeout 10 s, odpowiedź do 65536 znaków, host spoza listy IP jest rozwiązywany (wszystkie adresy A i AAAA), każdy adres walidowany po rozwiązaniu, a połączenie przypięte do zwalidowanego IP (ochrona przed DNS rebinding, fala 39). Adresy CGNAT 100.64.0.0/10 są blokowane zawsze; wyjątki przez `ACOS_TELEPHONY_ALLOW_CIDRS` (fala 41).

### Webhook HMAC
- Nagłówki `x-acos-signature` i `x-acos-timestamp`; HMAC-SHA256(sekret, `timestamp.body`) w hex, opcjonalny prefiks `sha256=`.
- Porównanie `timingSafeEqual`; tolerancja znacznika 300 s. Kody odrzuceń: `signature_missing`, `signature_invalid`, `timestamp_invalid`, `timestamp_stale`.
- Sekret kanału: `ACOS_TELEPHONY_WEBHOOK_SECRET_<KOD_KANAŁU>` (wielkie litery, `-` na `_`); brak sekretu oznacza odrzucenie.

### DLR Jasmin
- Jasmin nie podpisuje callbacków i nie pozwala dodać nagłówków, więc `url-token`: parametr `t` w `dlr-url` = HMAC-SHA256(sekret, `jasmin-dlr.` + kanał) w hex, porównanie w stałym czasie.
- Token jest stałym znacznikiem kanału bez ochrony replay (callback idempotentny, wymagany TLS). `POST /v1/channels/sms/callback/:channel`; zły token daje `401 signature_invalid`.

### Trasy i limity
- `POST /v1/channels/sip/events/:channel`, `POST /v1/channels/sip/click-to-call`, `POST /v1/channels/sms/send` (202 draft lub sent, 409 blocked, 502 błąd dostawcy).
- Limit żądań 120 na 60 s per klucz (429 z `retry-after`). Odpowiedź SMS typu STOP lub WYPISZ rejestruje opt-out globalny i dla kanału.

### Metryki
- Format Prometheus, bez PII: `telephony_sent_total`, `telephony_send_errors_total` (etykieta `reason`), `telephony_dlr_total` (`state`), `telephony_call_events_total` (`provider`, `type`).
- Instrumentacja adapterów i ujścia zdarzeń; zdarzenia trafiają do audytu.

## Konsekwencje
- Bezpieczne domyślne: bez jawnego `live` i allowlisty jest `draft` i brak ruchu sieciowego.
- Przejście na `live` wymaga świadomej decyzji; wartości niezweryfikowane na żywych bramkach (`docs/integrations/telephony-verification.md`).
- Brak pamięci nonce; ochrona replay ogranicza się do okna 300 s.
