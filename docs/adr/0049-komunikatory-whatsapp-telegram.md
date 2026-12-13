# ADR 0049: Komunikatory (WhatsApp Cloud API, Telegram Bot API)

Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
- Dwa adaptery kanału `chat` (`ChannelAdapter`) na wspólnym szkielecie `RealMessengerAdapter` (`apps/core/src/channels/adapters/messengers`): wysyłka tylko w trybie `execute` (assertMode, bramka `executeAllowed`, `decisionRef`), domyślnie `draft`. Flaga `ACOS_MESSENGERS_ENABLED`.
- WhatsApp Cloud API: `POST /{v27.0}/{phoneNumberId}/messages`, Bearer z `SecretStore`, typy `text` (okno 24 h) i `template` (zawsze dozwolony). Telegram Bot API: `POST /bot<token>/sendMessage`, token w ścieżce, `chat_id` odbiorcy.
- Odbiorca z `RecipientResolver.numberFor` tuż przed wysyłką; numer E.164 (WhatsApp) lub `chat_id` (Telegram) nie trafiają do logów ani audytu.
- Odbiór: webhooki przez K2. Meta `X-Hub-Signature-256` (HMAC-SHA256 app secret, surowe ciało) + GET `hub.challenge`; Telegram `X-Telegram-Bot-Api-Secret-Token` z `setWebhook(secret_token)`, alternatywa `getUpdates`.
- Okno 24 h: wolny tekst poza oknem odrzucany jako `wa_window_closed` bez zapytania; każda wiadomość przychodząca otwiera okno (`ConversationWindowStore`, domyślnie pamięć).
- Treść przychodząca untrusted (`taint: 'untrusted'`), nie trafia do promptu; opt-out ze słów STOP i komend `/stop`, `/unsubscribe`.

## Alternatywy
- Jeden adapter generyczny HTTP (z telefonii): odrzucone, brak specyfiki okna 24 h, podpisów Meta/Telegrama i limitów tekstu.
- Wspólny retry dla timeoutów i 5xx: odrzucone, wysyłka komunikatora nie jest idempotentna po stronie dostawcy (ryzyko duplikatu). Retry tylko 429.
- Telegram: brak potwierdzeń dostarczenia botom, więc przyjecie przez serwer = `delivered` (najlepszy dostępny sygnał).

## Ryzyka
- Timeout bez odpowiedzi = wynik nieznany (możliwy dublet przy ręcznym ponowieniu); ochrona `MessengerIdempotencyStore` (domyślnie pamięć; Z1 podaje trwały) i de-duplikacja w locie.
- Webhooki Meta mogą przyjść w odwrotnej kolejności: `applyStatus` nie cofa stanu końcowego.
- Kody błędów i pełne listy statusów dostawców nie zostały w całości przeczytane; nieznane mapują się na `unknown`.
- Brak testu na żywo; zachowanie sandboxów i realne limity niepotwierdzone.
