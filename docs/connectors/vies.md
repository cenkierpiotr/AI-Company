# VIES (weryfikacja VAT UE)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_VIES_ENABLED (włącza tylko `1`)
Tryby: read (domyślny), draft
Procesy: p2p, order-to-cash, company-profile
Wersja API: VIES REST (bez numeru wersji), https://ec.europa.eu/taxation_customs/vies/

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://ec.europa.eu/taxation_customs/vies/#/technical-information | 2026-12-12 (z wiedzy, nie pobrano) | REST: `GET /taxation_customs/vies/rest-api/ms/{kraj}/vat/{numer}`; pola `isValid`, `name`, `userError` |

## Endpointy i uwierzytelnianie
Host `https://ec.europa.eu`, bez uwierzytelniania. Odpowiedź 200 z `userError` (np. `MS_UNAVAILABLE`, `MS_MAX_CONCURRENT_REQ`) to awaria państwa członkowskiego, nie "nieważny": mapowane na UNAVAILABLE.

## Limity i kody błędów
Brak jawnych limitów; ograniczenia współbieżności per państwo. 429 z `Retry-After` i 5xx przez `mapHttpError`.

## Idempotencja
Tylko odczyt.

## Nieufna treść
Nazwa i adres z rejestru to dane zewnętrzne (untrusted).

## Mapowanie na port ACOS
`ViesLookup.check`. Dodano `createViesConnector()`.

## Fixture'y
Syntetyczne, w kształcie odpowiedzi REST (`test/fixtures/session.json`).

## Uwagi dla Z1
Wpis w compose.ts za flagą. Niezweryfikowane: aktualność ścieżki REST (alternatywa: `POST /rest-api/check-vat-number`).

## Wynik
K9 zbudowane: `ViesConnector` (GET REST ec.europa.eu, parsuje isValid/name/userError) + `createViesConnector()` z `FetchHttpTransport` (timeout 20 s). `userError` poza VALID/INVALID mapowane na UNAVAILABLE, "name ---" na null. Port `ViesLookup.check` bez zmian. 9 testów PASS, `tsc` build i eslint bez błędów. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
