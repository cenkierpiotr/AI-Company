# Weryfikacja konektora ksef-read z dokumentacją KSeF 2.0 (F-01)

Data: 2026-12-02. Pakiet: `packages/connectors/ksef-read`. Źródła pobrane realnie: repozytorium https://github.com/CIRFMF/ksef-docs (pliki `*.md`, `faktury/schemy/FA/schemat_FA(3)_v1-0E.xsd`) oraz OpenAPI https://api-test.ksef.mf.gov.pl/docs/v2/openapi.json (info.version v2).

Zastrzeżenie: nadal nie ma dostępu do środowiska testowego z tokenem (bramka G4), więc nagrania w repo pozostają syntetyczne; zweryfikowano kontrakt (ścieżki, schematy, enumy, limity), nie realne zachowanie serwera.

| Element | Źródło | Stan | Uwagi |
|---|---|---|---|
| Bazowe URL test/demo/prod | https://github.com/CIRFMF/ksef-docs/blob/main/srodowiska.md ; OpenAPI `servers` | zgodne | `https://api-test.ksef.mf.gov.pl/v2`, `api-demo...`, `api.ksef.mf.gov.pl/v2`. |
| Challenge | OpenAPI `POST /auth/challenge` (bez auth) | zgodne | Odpowiedź: `challenge` (36 zn.), `timestamp`, `timestampMs`, `clientIp`. Ważny 10 min (uwierzytelnianie.md). |
| Szyfrowanie tokenu KSeF | uwierzytelnianie.md, schemat `InitTokenAuthenticationRequest` | zgodne | `token|timestampMs`, RSA-OAEP SHA-256, certyfikat o `usage=KsefTokenEncryption`, Base64. |
| `contextIdentifier.type` | OpenAPI `AuthenticationContextIdentifierType` (Nip, InternalId, NipVatUe, PeppolId) | poprawione | Było `nip`, jest `Nip` (wielka litera). |
| `POST /auth/ksef-token` | OpenAPI | zgodne | Odpowiedź `referenceNumber` + `authenticationToken` (JWT). Opcjonalne `publicKeyId`, `authorizationPolicy` nieużywane. |
| Status uwierzytelnienia | OpenAPI `GET /auth/{referenceNumber}`, `AuthenticationOperationStatusResponse` | poprawione | Kody: 100 w toku, 200 sukces, 415/425/450 niepowodzenie. Klient odpytuje przy 100 (limit prób, `sleep` wstrzykiwalny), inny kod = błąd. Wcześniej brak pętli. |
| Redeem / refresh | OpenAPI `POST /auth/token/redeem`, `/auth/token/refresh` | poprawione | Redeem zwraca oba tokeny (teraz wymagane przez Zod); refresh zwraca tylko `accessToken`. Refresh token do 7 dni (uwierzytelnianie.md). |
| Klucze publiczne MF | OpenAPI `GET /security/public-key-certificates` | zgodne | Certyfikat DER Base64, `usage`: KsefTokenEncryption, SymmetricKeyEncryption. |
| Zapytanie o metadane | OpenAPI `POST /invoices/query/metadata`, `InvoiceQueryFilters` | poprawione | `subjectType: Subject2` (nabywca) zgodne. `dateRange.from/to` muszą być date-time (teraz `T00:00:00Z`/`T23:59:59Z`), maks. 100 dni (walidacja przed requestem). |
| Paginacja | OpenAPI parametry `pageOffset` (min 0), `pageSize` (10-250) | poprawione | Rozmiar strony ograniczany do 10-250. `isTruncated` (limit 10 000) traktowane jako błąd zamiast cichej utraty danych. |
| `grossAmount` w metadanych | OpenAPI `InvoiceMetadata` (`number`, double) | poprawione | Było string; teraz liczba, przeliczana na grosze przez zaokrąglenie. |
| Format numeru KSeF | OpenAPI `KsefNumber` (35/36 zn., regex) | poprawione | Walidacja oficjalnym regexem (`KSEF_NUMBER`); fixtures i fake server używają poprawnych numerów. Numery referencyjne: 36 zn. |
| Pobranie XML po numerze | OpenAPI `GET /invoices/ksef/{ksefNumber}` (200 `application/xml`) | zgodne | Dodano `Accept: application/xml`. Nagłówki odpowiedzi `x-ms-meta-hash` (SHA-256) dostępne, jeszcze nieużywane do weryfikacji integralności. |
| Autoryzacja | OpenAPI `security: Bearer` | zgodne | `Authorization: Bearer <accessToken>`. |
| Błędy i limity | limity/limity-api.md, OpenAPI 429 | zgodne | 429 z `Retry-After` (s) mapowane na RATE_LIMITED. Limity: metadane 8/s, 16/min, 20/h; pobranie faktury 8/s, 16/min, 64/h (per kontekst + IP). |
| Sesja online (wysyłka) | OpenAPI `POST /sessions/online`, `.../invoices`, `.../close`, `GET /sessions/{ref}/invoices/{ref}` | zgodne | `formCode` FA (3) / 1-0E / FA; klucz AES-256 32 B, IV 16 B, RSA-OAEP SHA-256; AES-256-CBC PKCS#7; pola `SendInvoiceRequest` zgodne. Poza zakresem odczytu. |
| XML FA(3): przestrzeń nazw i elementy | `schemat_FA(3)_v1-0E.xsd` | zgodne | `http://crd.gov.pl/wzor/2025/06/25/13775/`; P_1, P_2, P_6, P_13_x, P_14_x, P_15, RodzajFaktury, FaWiersz, NrRB, DaneFaKorygowanej potwierdzone. |
| XML FA(3): pola VAT | ten sam XSD | poprawione | `P_14_6` i `P_14_7` nie istnieją w XSD (usunięte); dodano `P_13_6_2`, `P_13_6_3` (0%) oraz `P_13_8`, `P_13_9` (np). |
| Czas życia access tokenu | uwierzytelnianie.md ("kilkanaście minut", pole `exp`) | niezweryfikowane | Brak liczby w dokumentacji; klient czyta `validUntil` z odpowiedzi. |
| Realne nagrania kontraktowe | wymaga tokenu (G4) | niezweryfikowane | Fixtures syntetyczne. |

## Otwarte uwagi

- Limit 20 żądań/h na `/invoices/query/metadata` jest bardzo niski. Dokumentacja zaleca eksport paczek (`POST /invoices/exports`) przy większym wolumenie; konektor go nie implementuje. Do decyzji przed produkcją.
- `GET /auth/rev2/{referenceNumber}` istnieje obok `/auth/{referenceNumber}` (pole `authenticationMethod` oznaczone jako deprecated); klient używa pierwszego, zgodnie z przewodnikiem.
- P_13_5/P_14_5, P_13_10, P_13_11 (procedury szczególne, odwrotne obciążenie, marża) nie są mapowane przez parser.
