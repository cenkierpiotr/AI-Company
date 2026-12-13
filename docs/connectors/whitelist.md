# Biała lista podatników VAT (MF)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_WHITELIST_ENABLED (włącza tylko `1`)
Tryby: read (domyślny), draft
Procesy: p2p, collections, company-profile
Wersja API: wl-api v1, https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.gov.pl/web/kas/api-wykazu-podatnikow-vat | 2026-12-12 (z wiedzy, nie pobrano; PDF opisu zwrócił 404) | host `wl-api.mf.gov.pl`, `/api/search/nip/{nip}?date=`, `/api/check/nip/{nip}/bank-account/{nrb}?date=`; test: `wl-test.mf.gov.pl:9091` |

## Endpointy i uwierzytelnianie
Publiczne, bez uwierzytelniania; wyłącznie GET; data w formacie YYYY-MM-DD (nie z przyszłości).

## Limity i kody błędów
API MF ma dzienne limity zapytań; 429 z `Retry-After` oraz 5xx mapowane przez `mapHttpError`. Dokładne liczby do potwierdzenia w opisie API.

## Idempotencja
Tylko odczyt.

## Nieufna treść
Nazwy podmiotów to dane zewnętrzne (untrusted).

## Mapowanie na port ACOS
`WhitelistLookup.checkAccount/search`. Dodano `createWhitelistConnector()`.

## Fixture'y
Syntetyczne, kształt wg opisu API.

## Uwagi dla Z1
Wpis w compose.ts za flagą.

## Wynik
K9 zbudowane: `WhitelistConnector` (GET /api/check i /api/search na wl-api.mf.gov.pl, walidacja NIP/NRB/data, normalizacja numeru rachunku) + `createWhitelistConnector()` z `FetchHttpTransport` (timeout 20 s). 429 -> RATE_LIMITED z retry_after, 5xx -> UNAVAILABLE. Port `WhitelistLookup` bez zmian. 8 testów PASS, `tsc` build i eslint bez błędów. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
