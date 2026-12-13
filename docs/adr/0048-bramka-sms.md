# ADR 0048: Bramka SMS (SMSAPI, Twilio)

Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
- Dwa adaptery kanału `sms` (`ChannelAdapter`) na wspólnym szkielecie: wysyłka tylko w trybie `execute` (assertMode, bramka, `decisionRef`), domyślnie `draft`. Flaga `ACOS_SMS_GATEWAY_ENABLED`.
- Numer odbiorcy z `RecipientResolver` tuż przed wysyłką; treść i numer nie trafiają do logów ani audytu.
- Idempotencja: klucz z odbiorcy i treści; SMSAPI przez `idx` + `check_idx`, Twilio przez magazyn kluczy bez automatycznych powtórzeń POST.
- DLR i odpowiedzi przez weryfikatory K2: Twilio podpis HMAC-SHA1, SMSAPI token w `notify_url` + allowlista IP (dostawca nie podpisuje).
- Zgody, okno godzin i opt-out zostają w `compliance.ts`; opt-out z odpowiedzi STOP przekazywany jako flaga do sinka.

## Alternatywy
- Jeden adapter generyczny HTTP (jest w telefonii): brak specyfiki idempotencji i podpisów.
- Wspólny retry także dla Twilio: odrzucone, ryzyko podwójnej wysyłki.

## Ryzyka
- SMSAPI DLR bez podpisu: token w URL może trafić do logów; allowlista IP łagodzi.
- Kody błędów i pełna lista statusów SMSAPI nie zostały w całości przeczytane; nieznane statusy mapują się na `unknown`.
- Brak testu na żywo; zachowanie sandboxów dostawców niepotwierdzone.
