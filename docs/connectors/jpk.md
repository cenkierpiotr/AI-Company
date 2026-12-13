# JPK_V7M(3) (jpk)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_JPK_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (assertMode + decisionRef + zatwierdzenie człowieka `approvedBy`)
Procesy: authority-filing
Wersja API: JPK Specyfikacja interfejsów v4.0 (REST), schemat JPK_V7M(3) 1-0E, https://crd.gov.pl/wzor/2025/12/19/14090/

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.gov.pl/attachment/42a83710-5bf4-49e4-bf38-284c460d628c (Specyfikacja interfejsów JPK v4.0) | 2026-12-12 | przepływ wysyłki trzykrokowej (InitUploadSigned, PUT blob, FinishUpload), Status, uWPO: kształty JSON, ścieżki `/api/Storage/*`, kod 170 duplikat |
| https://crd.gov.pl/wzor/2025/12/19/14090/schemat.xsd (JPK_V7M(3)) | 2026-12-12 | układ pliku: Naglowek, Podmiot1, Ewidencja, kontrola sum (SprzedazCtrl, ZakupCtrl), pola K_13-K_43 |
| Adresy bramek: e-dokumenty.mf.gov.pl (produkcja), test-e-dokumenty.mf.gov.pl (test) | 2026-12-12 | `GATE_PROD_URL`, `GATE_TEST_URL` |

## Endpointy i uwierzytelnianie
Wysyłka trzykrokowa na `https://e-dokumenty.mf.gov.pl`:
1. `POST /api/Storage/InitUploadSigned` (XML InitUpload podpisany XAdES-BES; wstrzyknięty `MetadataSigner`, klucz z `SecretStore`) zwraca `ReferenceNumber` i listę `RequestToUploadFileList` z adresami SAS do blobów Azure.
2. `PUT <Url>` bloba `.zip.001.aes` pod adres SAS z nagłówkami z `HeaderList` (wstrzyknięty `BlobUploader`). XML -> ZIP -> AES-256-CBC (PKIK#7), klucz AES zaszyfrowany kluczem publicznym MF (RSA PKCS#1); skróty SHA-256 (oryginał) i MD5 (część).
3. `POST /api/Storage/FinishUpload` (JSON `ReferenceNumber` + `AzureBlobNameList`) kończy wysyłę.
4. `GET /api/Storage/Status/{ref}`: status (100/101/120 w toku, 200 z `Upo`, pozostałe odrzucenie; kod 170 w 400 = duplikat).
Retry tylko dla PUT bloba i Status (idempotentne); Init i Finish NIE są powtarzane. Uwierzytelnienie podpisem XML; brak nagłówka `authorization`, co potwierdzają testy nagrania.

## Limity i kody błędów (mapowanie przez mapHttpError)
400/401/403/422 = odrzucenie (`REJECTED`, bez dalszych kroków), 429 = RATE_LIMITED z `Retry-After` bez ponowienia, 5xx i timeout = `OUTCOME_UNKNOWN` (wynik niepewny, człowiek sprawdza w bramce). Limit 60 MB na część (podział na wiele części niezaimplementowany: `TOO_LARGE`).

## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
`JpkLedger` per `draftId` (skrót liczony bez `DataWytworzeniaJPK`, więc ten sam okres i treść = ten sam szkic niezależnie od czasu): stan `sending` blokuje drugie wysłanie, `sent`/`accepted` zwraca wynik z `reused=true`. Po odrzuceniu rekord usuwany. Testy: drugie `submit` = `reused=true` i dwa requesty (Init, Finish bez zmian); 5xx przy Init = blokada.

## Nieufna treść (taint/untrusted, ścieżka guardrails)
Konektor tylko wysyła i parsuje odpowiedzi przez strażniki typów (zod strict + JSON parse). Odpowiedź niezgodna z oczekiwanym formatem = `BAD_REPLY`, nie zgadywanie. Opisy MF trafiają do komunikatu błędu, nie do promptu agenta.

## Mapowanie na port ACOS
Bez zmian publicznego API: `JpkPort { prepareFiling; submit }` i `FakeJpkConnector` (draft) zostają. `HttpJpkConnector implements Connector, JpkPort` buduje treść z `buildJpkV7m3` (VAT, stawki 0/5/8/23, kwoty w groszach, kontrola sum; sekcja Deklaracja w XSD ma minOccurs=0 i nie jest generowana, deklaracja VAT-7 poza systemem; JPK_V7K(3) poza zakresem). `assertMode` w konstruktorze; `API_VERSION` stała w `manifest.ts`.

## Fixture'y (źródło, URL, data)
Odpowiedzi w `test/jpk.contract.test.ts` zbudowane wg Specyfikacji interfejsów JPK v4.0 (2026-12-12): `InitUpload` JSON z `ReferenceNumber`, `RequestToUploadFileList`, `HeaderList` (`Content-MD5`, `x-ms-blob-type`); Status JSON `Code`/`Description`/`Upo`; błąd 400 ze `Code: 170`. Klucz publiczny w teście: wygenerowany lokalnie RSA-2048 (nie klucz MF). Bez XSD w fixtures (walidację schematu wykonuje MF).

## Uwagi dla Z1
- Dodać `ACOS_JPK_ENABLED` do `module-flags.ts` i wpis w `compose.ts`: `new HttpJpkConnector({ transport: <FetchHttpTransport>, uploader: <fetch impl>, signer: <XAdES ze SecretStore>, taxpayer, mfPublicKeyPem: <z /security publicznych kluczy MF>, ledger: <trwały>, mode, gates, decisionRef })`.
- `MetadataSigner` (XAdES-BES) i trwały `JpkLedger` implementuje Z1 z biblioteką podpisu wybraną w ADR 0034; pakiet deklaruje interfejsy (domyślnie `InMemoryJpkLedger`), bez nowej zależności npm.
- Aktualny klucz publiczny MF pobrać z dokumentacji bramki przy konfiguracji.

## Wynik
Zbudowane: `HttpJpkConnector`, `v7m3.ts` (generator JPK_V7M(3)), `package.ts` (ZIP/AES/podpisane metadane InitUpload), `manifest.ts`, testy `test/jpk.contract.test.ts`, ADR 0034. Niezweryfikowane na żywo (brak środowiska testowego bramki MF). Hash commita i liczba testów: patrz wpis w `.ai/LOG.md`.
