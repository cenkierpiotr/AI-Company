# Spike KSeF 2.0 (M3-T01)

Status: częściowy. Brak dostępu do KSeF (bramka G4), więc wszystkie nagrania i faktury w repo są **syntetyczne**. Kształty endpointów w `ksef-client.ts` to hipotezy do zweryfikowania z dokumentacją MF przed pierwszym realnym nagraniem (`pnpm --filter @acos/ksef-read record`). Niczego tu nie traktować jako potwierdzonego faktu o API MF.

## 1. Uwierzytelnienie (zweryfikowane z dokumentacją MF 2026-12-02, patrz docs/integrations/ksef-verification.md)
- Token KSeF: challenge, następnie token zaszyfrowany kluczem publicznym MF (RSA-OAEP), wstrzykiwany jako funkcja `encrypt` (klucz i token nigdy w repo).
- Sesja: access token + refresh. Klient odświeża po 401 raz, potem zwraca `UNAUTHENTICATED`.
- Czasy życia tokenów i sesji: do ustalenia z dokumentacji MF (nieznane).
- Uwaga: ciało żądania uwierzytelnienia jest losowe (szyfrogram), więc nagrania realnego logowania nie odtworzą się w `ReplayTransport` (klucz = metoda + ścieżka + ciało). Użyć sesji syntetycznej albo znormalizować ciało.

## 2. Limity i okno odpytywania
- Limity zapytań: zweryfikowane w dokumentacji (metadane 20/h, pobranie faktury 64/h, patrz ksef-verification.md). Klient respektuje `Retry-After` (domyślnie 30 s).
- Okno odpytywania w SDK: 07:00-18:30 Europe/Warsaw (`window.ts`).

## 3. Zakres odczytu
Tylko odczyt: lista metadanych i pobranie XML faktury FA(3). Brak ścieżki `execute`; tryb `execute` jest zablokowany bez bramki `execute_allowed` (`assertMode`). Test `no-execute-m3` należy do T08.

## 4. Parser FA(3)
Własny, bezpieczny parser XML (odrzuca DOCTYPE/ENTITY, limit głębokości). Kwoty w groszach (liczby całkowite). 20 faktur testowych: VAT, KOR, ZAL, wiele stawek, rachunki spoza listy, treść z "instrukcją" traktowana jako dane. Oczekiwane wartości liczy generator niezależnie (oracle).

## 5. Mapowanie błędów na Actionable Error (bez nowych kodów)
| HTTP | Kod | retryable |
|---|---|---|
| 400, 422 | VALIDATION_FAILED | nie |
| 401 | UNAUTHENTICATED | nie |
| 403 | FORBIDDEN | nie |
| 404 | NOT_FOUND | nie |
| 429 | RATE_LIMITED (Retry-After) | tak |
| 5xx | UNAVAILABLE | tak |
| inne | INTERNAL | nie |

## 6. Harmonogram obowiązkowego KSeF dla firmy użytkownika
Do ustalenia (nieznany status podatnika i daty graniczne). Wymaga decyzji użytkownika; nie zgadujemy.

## 7. Kryteria go/no-go (a-f)
a. Dostęp do środowiska testowego KSeF i token (G4): NIE.
b. Weryfikacja endpointów z dokumentacją MF: TAK (docs/integrations/ksef-verification.md).
c. Realne nagranie kontraktowe (bez sekretów) zastępujące syntetyczne: NIE.
d. Parser zgodny z oficjalnym schematem XSD FA(3) na realnych próbkach: NIE (tylko syntetyczne).
e. Limity i czasy życia sesji potwierdzone: NIE.
f. Decyzja o harmonogramie obowiązku KSeF: NIE.

Rekomendacja: adapter `ksef-xml-file` (eksport ręczny) jest gotowy do użycia już teraz; `ksef-api` pozostaje NO-GO do spełnienia a-f.

## 8. Weryfikacja endpointow (02.12.2026, D-01)
Zrodlo: CIRFMF/ksef-docs i OpenAPI api-test.ksef.mf.gov.pl/docs/v2. Bazy API: test `https://api-test.ksef.mf.gov.pl/v2`, demo `https://api-demo.ksef.mf.gov.pl/v2`, prod `https://api.ksef.mf.gov.pl/v2`. Potwierdzone: `/auth/challenge`, `/auth/ksef-token` (RSA-OAEP SHA-256 z `token|timestampMs`), `/auth/{ref}`, `/auth/token/redeem` (jednorazowo), `/auth/token/refresh`, `GET /security/public-key-certificates` (usage KsefTokenEncryption, SymmetricKeyEncryption), sesja online `/sessions/online` (AES-256-CBC, klucz RSA-OAEP, 12 h), `/invoices`, `/close`, `/invoices/query/metadata`, `/invoices/ksef/{nr}`. Niepotwierdzone (do realnego testu na srodowisku test): dokladne nazwy pol odpowiedzi metadanych, wartosc `formCode` dla FA(3), sciezka statusu faktury w sesji.
Konfiguracja: `loadKsefConfig` (KSEF_ENV test|demo|prod, KSEF_CONTEXT_NIP, KSEF_TOKEN z env, https i domena ksef.mf.gov.pl wymuszone), `createFetchTransport`, `KsefApiSource.openSession/sendInvoice/closeSession/invoiceStatus`.
