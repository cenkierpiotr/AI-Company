# GUS BIR (REGON)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_GUS_ENABLED (włącza tylko `1`)
Tryby: read (domyślny), draft
Procesy: company-profile, sales-lead, p2p
Wersja API: BIR1.2 (przestrzeń nazw `http://CIS/BIR/PUBL/2014/07`), https://api.stat.gov.pl/Home/RegonApi

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://api.stat.gov.pl/Home/RegonApi | 2026-12-12 | limity, tryb uzyskania klucza produkcyjnego, wyszukiwanie po REGON/NIP/KRS |
| Instrukcja techniczna BIR1.2 (ZIP ze strony powyżej) | nieodczytana | koperta SOAP i adresy wzięte z wiedzy o usłudze; do potwierdzenia w instrukcji |

## Endpointy i uwierzytelnianie
- Produkcja: `https://wyszukiwarkaregon.stat.gov.pl/wsBIR/UslugaBIRzewnPubl.svc`; test: `https://wyszukiwarkaregontest.stat.gov.pl/...` (`ACOS_GUS_ENV=test`).
- SOAP 1.2 z WS-Addressing (`wsa:To`, `wsa:Action`), `Zaloguj` kluczem użytkownika zwraca `sid`, kolejne wywołania z nagłówkiem HTTP `sid`.
- Klucz: `ACOS_GUS_API_KEY` (docelowo SecretStore); produkcyjny na wniosek mailowy do GUS (usługa bezpłatna).

## Limity i kody błędów
Na użytkownika: 8:00-16:59 6000/h, 120/min, 3/s; poza godzinami więcej. 429 i 5xx mapowane przez `mapHttpError`. Wygasła sesja: jedno ponowne logowanie.

## Idempotencja
Tylko odczyt, brak skutków ubocznych.

## Nieufna treść
Odpowiedź (nazwa podmiotu) to dane zewnętrzne: traktować jako untrusted, nie wstawiać do promptu agenta poza ścieżką guardrails.

## Mapowanie na port ACOS
`GusLookup.byNip`. Port bez zmian; dodano `createGusConnector(env)`.

## Fixture'y
`test/fixtures/session.json`: syntetyczne (własne), kształt wg instrukcji BIR. Prawdziwe odpowiedzi bywają MTOM (multipart); parser szuka znaczników w surowym tekście.

## Uwagi dla Z1
Wpis do compose.ts: `createGusConnector(process.env)` za `isConnectorEnabled(connectorManifest, env)`.
Niezweryfikowane: dokładny kształt koperty (do porównania z WSDL), obsługa MTOM, pusty wynik jako `<DaneSzukajPodmiotyResult/>`.

## Wynik
K9 zbudowane: `GusConnector` (SOAP 1.2 z WS-Addressing, Zaloguj -> sid, DaneSzukajPodmioty) + `createGusConnector(env)` z `FetchHttpTransport` (timeout 20 s). Port `GusLookup.byNip` bez zmian. 10 testów PASS (nagrania + fabryka + 429/503 + ponowne logowanie), `tsc` build i eslint bez błędów. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
