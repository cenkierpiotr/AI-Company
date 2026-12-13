# E-podpis (Autenti, XAdES-BES lokalny)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_ESIGN_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute
Procesy: legal-contract, board-resolution, hr-recruitment
Wersja API: Autenti `v1-zalozenie` (zob. uwaga), lokalny XAdES-BES (ETSI 19 000)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developers.autenti.com | 2026-12-12 (Stoplight, nie odczytane automatycznie) | REST OAuth2 (Bearer), koperty dokumentów, status i pobranie podpisanych plików |
| ETSI EN 319 12-1 v1.3.2 (XAdES-BES) | 2026-12-12 (z wiedzy) | struktura `Signature`, `SignedProperties`, `SigningCertificate`, skróty sha256 |

## Endpointy i uwierzytelnianie
Autenti: `POST /v1/documents` (koperta), `GET /v1/documents/{id}` (status), `GET /v1/documents/{id}/signed` (pobranie). Token OAuth2 `Bearer` przez `OAuth2Client` (grant `client_credentials`). Stała `AUTENTI_API_VERSION` wysyłana w nagłówku `x-acos-api-version`.
Lokalny XAdES-BES: klucz i certyfikat z `SecretStore` (`esign:xades:key`, `esign:xades:cert`); klucze RSA i EC (ECDSA z `dsaEncoding: ieee-p1363`).

## Limity i kody błędów
429 z `Retry-After`, 5xx i timeouty przez `withRetry` (tylko GET i POST z kluczem idempotencji). 404 mapowane na NOT_FOUND, błąd walidacji odpowiedzi na UNAVAILABLE. `MAX_DOC_BYTES = 20 MB`.

## Idempotencja
`idempotencyKey` (min. 8 znaków) jako `externalId` koperty i klucz deduplikacji w pamięci procesu: to samo wywołanie dwa razy = jedna koperta (`reused: true`). POST 5xx z kluczem jest ponawiany.

## Nieufna treść
Nazwy dokumentów i podpisujących traktowane jako nieufne: uciekane przy emitowaniu XML XAdES (`& < > "`), brak wstrzyknięcia znaczników w strukturze podpisu.

## Mapowanie na port ACOS
`EsignPort { createEnvelope; status; download }`. Klienci: `AutentiConnector` (sieć), `LocalXadesConnector` (XAdES-BES lokalny), `FakeEsignConnector` (atrapa). `validateRequest` wymaga `decisionRef` i akceptacji człowieka w strefie `critical` w trybie execute. Manifest w `src/manifest.ts` (klucz `esign`, flaga `ACOS_ESIGN_ENABLED`, kierunek out).

## XAdES-BES
Podpis detaching: skróty dokumentu i `SignedProperties` sha256, `SigningCertificate` z certyfikatu X.509, metoda sygnatury zależna od klucza (RSA/EC). `verifyXadesBes` sprawdza skróty, podpis i zgodność certyfikatu z `CertDigest`. **To nie jest podpis kwalifikowany do archiwizacji** (brak znacznika czasu T i danych walidacyjnych LT); kwalifikowanym staje się dopiero z certyfikatem kwalifikowanym i walidacją zewnętrzną.

## Fixture'y
Syntetyczne, w kształcie odpowiedzi REST (`test/fixtures/session.json`).

## Uwagi dla Z1
Wpis w compose.ts za flagą `ACOS_ESIGN_ENABLED`. **Niezweryfikowane na żywo: ścieżki Autenti to założenie** (dokumentacja Stoplight niedostępna do automatycznego odczytu 2026-12-12); przed użyciem na żywo porównać z dokumentacją i nadpisać przez `AutentiEndpoints`. Nagłówek wersji `x-acos-api-version` może wymagać dostosowania do konwencji dostawcy.

## Wynik
Pakiet `packages/connectors/esign` (13 plików), 15 testów kontraktowych PASS, `tsc` i build bez błędów. ADR-0045. Status "zbudowany wg dokumentacji, niezweryfikowany na żywo".
