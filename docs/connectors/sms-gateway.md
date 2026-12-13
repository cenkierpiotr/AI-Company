# Bramka SMS (SMSAPI, Twilio)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out (odbiór DLR i odpowiedzi przez webhooki K2)
Flaga: ACOS_SMS_GATEWAY_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny, nic nie wysyła), execute (assertMode + bramka `executeAllowed` + `decisionRef`)
Procesy: collections, order-to-cash
Wersja API: SMSAPI `sms.do` (bez wersji w ścieżce, https://www.smsapi.pl/docs); Twilio `2010-04-01` (https://www.twilio.com/docs/messaging/api/message-resource)
Kod: `apps/core/src/channels/adapters/sms-{common,smsapi,twilio,dlr,manifest}.ts`, test `apps/core/test/channels/sms-gateway.test.ts`

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.smsapi.pl/docs | 2026-12-12 | `POST /sms.do`, Bearer OAuth, `to/message/from/format=json/idx/check_idx/notify_url/test`, odpowiedź JSON (`list[].id`, `status`), błąd JSON (`error`, `message`), callback DLR (`MsgId`, `status`, `status_name`, `idx`, do 5 wartości po przecinku, odpowiedź `OK`), brak podpisu, lista IP źródłowych, limit 100 żądań/s na IP |
| https://www.twilio.com/docs/messaging/api/message-resource | 2026-12-12 | `POST /2010-04-01/Accounts/{sid}/Messages.json`, Basic, `To/From|MessagingServiceSid/Body/StatusCallback`, statusy, limit `Body` 1600 |
| https://www.twilio.com/docs/usage/webhooks/webhooks-security | 2026-12-12 | `X-Twilio-Signature`: HMAC-SHA1 tokenem, URL + posortowane parametry, base64 |

Strona SMSAPI została odczytana tylko do znaku 100000 z ok. 202000 (m.in. pełna lista statusów i kodów błędów nieprzeczytana). Strona Twilio: odczytane 100000 z 160000 znaków.

## Endpointy i uwierzytelnianie
- SMSAPI: nagłówek `Authorization: Bearer <token>`, sekret `sms:smsapi:token`; `notify_url` dostaje parametr `k` wyprowadzony z sekretu `sms:smsapi:dlr_secret`.
- Twilio: Basic `AccountSid:AuthToken` (sekrety `sms:twilio:account_sid`, `sms:twilio:auth_token`); nadawca `from` albo `messagingServiceSid`.
- Odbiorca: `RecipientResolver.numberFor(recipientRef)` (pii_vault) tuż przed wysyłką, wymagany E.164. Numer nie trafia do logów ani audytu.

## Limity i kody błędów (mapowanie przez mapHttpError)
429 -> `provider_rate_limited` (z `Retry-After`), 5xx -> `provider_unavailable`, 401/403 -> `provider_unauthorized`, 400/422 -> `provider_rejected`, timeout -> `provider_timeout`. SMSAPI: błąd JSON 13/14 -> `provider_invalid_recipient`, 101-103/105 -> `provider_unauthorized`, 53 -> traktowany jako sukces (powtórzony idx). Twilio: kod 21211/21614 -> `provider_invalid_recipient`, 21610 -> `recipient_opted_out`. Kody błędów dostawców są tylko częściowo potwierdzone w dokumentacji (do potwierdzenia na koncie).

## Idempotencja
Klucz = skrót(kanał, odbiorca, treść). SMSAPI: klucz idzie jako `idx` z `check_idx=1`, więc retry (`withRetry`, `idempotent: true`) jest bezpieczny. Twilio nie ma udokumentowanego klucza dla Messages: POST nigdy nie jest powtarzany automatycznie, ochroną jest `SmsIdempotencyStore` (domyślnie pamięć; Z1 podaje trwały). Test "dwa razy to samo = jedno wywołanie" dla obu.
Ryzyko: timeout Twilio bez odpowiedzi = wynik nieznany (możliwy dublet przy ręcznym ponowieniu).

## Nieufna treść (taint/untrusted)
Webhooki DLR i odpowiedzi przychodzą jako `VerifiedEvent` (`untrusted: true`). Handlery przekazują do `ChannelEventSink` tylko stan, identyfikator i kod błędu; treść odpowiedzi (`Body`) trafia wyłącznie do `smsReply` z flagą `optOut` (słowa STOP, WYPISZ itd.), nie do promptu agenta.

## Mapowanie na port ACOS
Kontrakt `ChannelAdapter` (kod `sms`, kind `sms`): `validate` (do 670 znaków SMSAPI, 1600 Twilio), `prepare` (draft), `send` (tylko `execute`), `status` (DLR przez `applyDlr`; Twilio dodatkowo GET), `cancel` (Twilio: `Status=canceled`, tylko wiadomości zaplanowane; SMSAPI: false). Zgody, okno 8-20, limity i opt-out egzekwuje `compliance.ts` przed adapterem (bez zmian).

## Fixture'y (źródło, URL, data)
Odpowiedzi sukcesu/błędu SMSAPI i Twilio: przykłady z dokumentacji (URL i data w komentarzach testu). Podpis Twilio w teście wyliczony wg algorytmu z dokumentacji (strona nie podaje klucza do przykładu), więc test potwierdza zgodność z opisem, nie z żywym ruchem.

## Uwagi dla Z1
- Dodać `export * from './sms-*.js'` w `apps/core/src/channels/adapters/index.ts` (nie ruszone) i rejestrację w `default-registry.ts` przez `selectAdapter('sms', 'sms', decision, () => createSmsapiAdapter({...}))` lub Twilio; transport `FetchHttpTransport('https://api.smsapi.pl')` lub `('https://api.twilio.com')`.
- Trasy webhook (K2): `registerInboundWebhook('sms-smsapi', new SmsapiDlrVerifier({dlrSecret, allowedIps, ipHeader}), smsapiDlrHandler(sink))` i `('sms-twilio', new TwilioSignatureVerifier({authToken, url: <dokładny publiczny URL>}), twilioDlrHandler(sink, resolver))`. Handler musi też wołać `adapter.applyDlr(messageId, state)` (łączenie z `sink.smsStatus`).
- SMSAPI wysyła DLR metodą GET lub POST z parametrami w query; trasa K2 przyjmuje POST, więc w panelu ustawić POST albo dodać mapowanie query na rawBody. Odpowiedź na callback SMSAPI musi mieć treść `OK` (retry w przeciwnym razie), do dopasowania przy integracji.
- Zależności npm: brak nowych. Test używa `@acos/connector-sdk` i `@acos/crypto` (linki workspace istnieją w apps/core).

## Wynik
Zbudowane: adaptery SMSAPI i Twilio, weryfikatory DLR, handlery, manifest, ADR 0048. Niezweryfikowane na żywo.
