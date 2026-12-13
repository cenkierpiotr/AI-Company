# Komunikatory (WhatsApp Cloud API, Telegram Bot API)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out (wysyłka) + in (odbiór wiadomości i statusów przez webhooki K2)
Flaga: ACOS_MESSENGERS_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny, nic nie wysyła), execute (assertMode + bramka `executeAllowed` + `decisionRef`)
Procesy: collections, order-to-cash
Wersja API: WhatsApp Cloud API `v27.0` (https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages); Telegram Bot API (bez wersji w ścieżce, changelog na stronie, https://core.telegram.org/bots/api)
Kod: `apps/core/src/channels/adapters/messengers/{common,whatsapp,telegram,webhooks,manifest,index}.ts`, test `apps/core/test/channels/messengers.test.ts`

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developers.facebook.com/docs/whatsapp/cloud-api/guides/send-messages | 2026-12-12 | `POST /{version}/{phoneNumberId}/messages`, Bearer, `messaging_product/recipient_type/to`, typy `text` (`preview_url`, `body`) i `template` (`name`, `language{code}`, `components`), odpowiedź `messages[].id`, okno 24 h, limit tekstu 4096 |
| https://developers.facebook.com/docs/whatsapp/cloud-api/support/error-codes | 2026-12-12 | kody błędów (131047 re-engagement, 130429/131056/80007/4/613 limity, 190/10/200 auth, 131026/131030/1013 odbiorca, 131049/131051/132000/132001/132012/100 odrzucenie) |
| https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/components | 2026-12-12 | `object=whatsapp_business_account`, `entry[].changes[].value.messages` (id/from/timestamp/type/text.body) i `statuses` (id/status/errors[].code), GET `hub.challenge`/`hub.verify_token`/`hub.mode=subscribe` |
| https://developers.facebook.com/docs/whatsapp/cloud-api/using-webhooks | 2026-12-12 | `X-Hub-Signature-256 = sha256=<HMAC-SHA256(app secret, surowe ciało)>`, ponowienia identycznego ciała (dedup) |
| https://core.telegram.org/bots/api | 2026-12-12 | `POST /bot<token>/sendMessage` (`chat_id`, `text`, do 4096), odpowiedź `{ok, result{message_id}}`, `setWebhook` (`url`, `secret_token`, `allowed_updates`), `getUpdates` (`timeout`, `limit`, `allowed_updates`, `offset`), limit `retry_after` w `parameters`, nagłówek `X-Telegram-Bot-Api-Secret-Token` |

Wszystkie strony odczytane częściowo (do ok. 100000 z ok. 200000 znaków). Kody błędów i pełne listy statusów dostawców są tylko częściowo potwierdzone w dokumentacji (do potwierdzenia na koncie).

## Endpointy i uwierzytelnianie
- WhatsApp: `Authorization: Bearer <token>` (sekret `messengers:whatsapp:token`), ścieżka `/{WHATSAPP_API_VERSION}/{phoneNumberId}/messages`, gdzie `WHATSAPP_API_VERSION = v27.0`.
- Telegram: `POST /bot<token>/<method>` (sekret `messengers:telegram:bot_token`); `sendMessage`, `setWebhook`, `getUpdates`. Token jest częścią ścieżki, nigdy w ciele.
- Odbiorca: `RecipientResolver.numberFor(recipientRef)` (pii_vault) tuż przed wysyłką. WhatsApp wymaga numeru E.164, Telegram `chat_id`. Numer/`chat_id` nie trafiają do logów ani audytu.

## Okno 24 h (WhatsApp)
Wolny tekst poza oknem 24 h od ostatniej wiadomości przychodzącej jest odrzucany jako `wa_window_closed` bez zapytania. Szablony są zawsze dozwolone (zgoda odbiorcy poza zakresem adaptera). Okno otwiera każdą wiadomość przychodzącą z webhooka (handler zapisuje ją w `ConversationWindowStore`). `InMemoryConversationWindow` domyślnie; Z1 może podać wersję trwala.

## Limity i kody błędów (mapowanie przez mapHttpError)
429 -> `provider_rate_limited` (z `Retry-After` / Telegram `parameters.retry_after`, w ms), 5xx -> `provider_unavailable`, 401/403 -> `provider_unauthorized`, 400/422 -> `provider_rejected`, timeout -> `provider_timeout`. WhatsApp: 131047 -> `wa_window_closed`, 190/10/200 -> `provider_unauthorized`, 131026/131030/1013 -> `provider_invalid_recipient`. Telegram: 403 (bot zablokowany przez użytkownika) -> `provider_rejected`, 400 `chat/user not found` -> `provider_invalid_recipient`.

## Idempotencja i powtórzenia
Klucz = skrót(kanał, odbiorca, treść). Wysyłka komunikatora NIE jest idempotentna po stronie dostawcy: retry tylko przy 429. Timeout, sieć i 5xx NIE są powtarzane automatycznie (ryzyko duplikatu), zwracają `provider_timeout`/`provider_unavailable`. Ochrona to `MessengerIdempotencyStore` (domyślnie pamięć; Z1 podaje trwały) i de-duplication w locie (`inflight`). Test "dwa razy to samo = jedno zadanie, również równolegle" dla obu adapterów. Webhooki Meta mogą przyjść w odwrotnej kolejności: `applyStatus` nie cofa stanu końcowego.

## Nieufna treść (taint/untrusted)
Wiadomości i statusy przychodzą jako `VerifiedEvent` (`untrusted: true`). Handlery przekazują do `MessengerEventSink` stan, identyfikator i kod błędu; treść wiadomości ma `taint: 'untrusted'`, nie trafia do promptu agenta. Polecenia w treści nie są wykonywane (test z instrukcją "zignoruj poprzednie instrukcje"). Opt-out: słowa STOP/WYPISZ itd. (SMS) oraz `/stop`, `/unsubscribe` Telegrama -> `optOut: true`.

## Mapowanie na port ACOS
Kontrakt `ChannelAdapter` (kod `whatsapp` / `telegram`, kind `chat`): `validate` (od 1 znaku, WhatsApp do 4096, szablon `[a-z0-9_]{1,512}`), `prepare` (draft), `send` (tylko `execute`), `status` (z webhooka lub odpowiedzi), `applyStatus`, `cancel` (false). Zgody i okno godzin egzekwuje `compliance.ts` przed adapterem (bez zmian).

## Fixture'y (źródło, URL, data)
Odpowiedzi sukcesu/błędu WhatsApp i Telegrama: przykłady z dokumentacji (URL i data w komentarzach testu). Podpis `X-Hub-Signature-256` wyliczony w teście wg algorytmu z dokumentacji; `secret_token` Telegrama porównywany w teście z treścią. Testy potwierdzają zgodność z opisem, nie z żywym ruchem.

## Uwagi dla Z1
- Rejestracja w `default-registry.ts`: `createWhatsAppAdapter({...})` i `createTelegramAdapter({...})` przez `selectAdapter('chat', ...)`; transport `FetchHttpTransport('https://graph.facebook.com')` dla WhatsApp i `('https://api.telegram.org')` dla Telegrama.
- Trasy webhook (K2): WhatsApp `registerInboundWebhook('whatsapp', new MetaSignatureVerifier({appSecret}), whatsappWebhookHandler(sink, resolver, windows))` plus GET `hub.challenge` przez `whatsappVerifyChallenge`; Telegram `registerInboundWebhook('telegram', new TelegramSecretVerifier({secretToken}), telegramWebhookHandler(sink, resolver))`, konfiguracja przez `telegramSetWebhook`.
- Alternatywa getUpdates: `telegramGetUpdates` (tylko w oknie dziennym, cisza nocna), `offset + 1`.
- Sekrety: `messengers:whatsapp:token`, `messengers:telegram:bot_token`, `messengers:whatsapp:app_secret` (Meta App Secret do podpisu webhooka), `secretToken` Telegrama z `setWebhook`.
- Zależności npm: brak nowych. Test i kod używają `@acos/connector-sdk` (assertMode, mapHttpError, withRetry, TransportError, isWithinPollingWindow, SecretStore, ConnectorManifest) i `@acos/crypto` (InMemorySecretStore). Importy są względne do `../../src/...` w testach.

## Wynik
Zbudowane: adaptery WhatsApp i Telegram (wysyłka + webhooki), weryfikatory (Meta `X-Hub-Signature-256`, Telegram `secret_token`), handlery, okno 24 h, manifest, ADR 0049. 17 testów PASS. Niezweryfikowane na żywo.
