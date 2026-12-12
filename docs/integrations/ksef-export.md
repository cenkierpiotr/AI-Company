# Eksport paczek faktur KSeF 2.0

Pakiet: `packages/connectors/ksef-read`. Źródło: OpenAPI MF (`https://api-test.ksef.mf.gov.pl/docs/v2/openapi.json`, wersja 2.11.0) oraz ksef-docs (`limity/limity-api.md`, `pobieranie-faktur/przyrostowe-pobieranie-faktur.md`).

## 1. Cel

Eksport paczek (`POST /invoices/exports`) to zalecany przez MF sposób pobierania dużej liczby faktur i synchronizacji przyrostowej. Jest asynchroniczny i nie zużywa limitu `GET /invoices/ksef/{ksefNumber}` (8/16/64). Dla małych wolumenów zostaje `KsefApiSource.list` + `fetchXml`.

## 2. Przepływ

1. Klient generuje klucz AES-256 (32 B) i IV (16 B). Klucz jest szyfrowany RSA-OAEP SHA-256 certyfikatem MF o przeznaczeniu `SymmetricKeyEncryption` (`GET /security/public-key-certificates`).
2. `POST /invoices/exports`: `encryption` (`encryptedSymmetricKey`, `initializationVector`), `compressionType: Zip`, `filters` (`subjectType`, `dateRange` z `dateType` Issue, Invoicing lub PermanentStorage, `from`, `to`, `restrictToPermanentStorageHwmDate`). Odpowiedź 201 zawiera `referenceNumber`.
3. `GET /invoices/exports/{referenceNumber}`. Statusy: 100 w toku, 200 gotowe, 210 wygasło, 415 błąd odszyfrowania klucza, 420 zakres poza dostępnymi danymi, 500 i 550 błąd systemu.
4. Paczka ma części do 50 MB. Każda część jest szyfrowana osobno AES-256-CBC (PKCS#7) tym samym kluczem i IV. Część pobiera się z podpisanego URL bez tokenu (poza limitami API).
5. Weryfikacja `encryptedPartSize`/`encryptedPartHash` i po odszyfrowaniu `partSize`/`partHash` (SHA-256, Base64), sklejenie części w jeden ZIP.
6. ZIP zawiera `{ksefNumber}.xml` oraz `_metadata.json` (`invoices[]` w formacie InvoiceMetadata).

Ograniczenia MF: do 10 równoległych eksportów w kontekście, paczka do 10 000 faktur lub 1 GB, status dostępny 7 dni. Gdy wynik jest ucięty (`isTruncated`), odpowiedź niesie `lastPermanentStorageDate`, `lastIssueDate` lub `lastInvoicingDate`, od której należy zacząć kolejny eksport.

## 3. Limity żądań

Okno przesuwne (nie zeruje się o pełnej godzinie), progi req/s, req/min i req/h działają równolegle, liczone na parę kontekst + IP. Przekroczenie daje 429 i `Retry-After`.

| Operacja | req/s | req/min | req/h |
| --- | --- | --- | --- |
| POST /invoices/exports | 8 | 16 | 20 |
| POST /invoices/query/metadata | 8 | 16 | 20 |
| GET /invoices/exports/{ref} | 10 | 60 | 600 |
| GET /invoices/ksef/{ksefNumber} | 8 | 16 | 64 |

Maksymalny zakres dat jednego zapytania to 100 dni (UTC). Wartości produkcyjne należy potwierdzić operacją `GET /rate-limits`.

## 4. Planista

- `planExports({ from, to, subjectTypes, dateType })` dzieli zakres na przylegające okna do 100 dni, a każde okno na typy podmiotu (kolejność: data rosnąco, potem podmiot). Zwraca `minExportRequests` i `minDurationMs` (np. 30 zadań to minimum 1 h przy limicie 20/h).
- `SlidingWindowLimiter` czeka do pierwszej chwili, w której nie złamie żadnego progu, zamiast prowokować 429. Odpowiedź 429 blokuje grupę na `Retry-After`.
- `KsefExportRunner.run(plan)` wykonuje zadania, odpytuje status, pobiera i odszyfrowuje części, rozpakowuje ZIP, kontynuuje ucięte paczki i deduplikuje po numerze KSeF.

## 5. Bezpieczeństwo

- Pobranie części tylko po https, bez przekierowań, z limitem rozmiaru części.
- Rozpakowanie bez zależności: odrzuca nazwy ze ścieżkami i `..` (zip-slip), ma limity liczby wpisów i rozmiaru (zip-bomb), nie obsługuje ZIP64.
- Klucz AES istnieje tylko w pamięci jednego eksportu. Tokeny i klucze nie trafiają do logów ani komunikatów błędów.
- Błędy mapowane na Actionable Error przez `mapKsefError`.

## 6. Użycie

```ts
const plan = planExports({ from: '2026-11-01T00:00:00.000Z', to: '2026-12-01T00:00:00.000Z', subjectTypes: ['Subject2'] });
const limiter = new SlidingWindowLimiter({ nowMs: () => clock.now(), sleep });
const mfPublic = await fetchMfCertificate(transport, 'SymmetricKeyEncryption');
const runner = new KsefExportRunner({ api: ksefApiSource, limiter, mfPublic, download: createFetchPartDownloader(), sleep });
const { invoices, metadata } = await runner.run(plan);
```

`KsefApiSource.request` udostępnia sesję (Bearer, odświeżanie po 401) modułowi eksportu. Zegar jest wstrzykiwany (`nowMs`), kod nie używa `new Date()`.

## 7. Testy i zakres weryfikacji

`FakeKsefExportServer` implementuje przepływ z prawdziwym RSA-OAEP i AES-256-CBC, wielokrotnymi częściami, ucięciem paczki, uszkodzoną częścią i egzekwowaniem limitów (429). Testy: `test/ksef-export.test.ts`.

Brak kont testowych, więc NIE zweryfikowano na żywym środowisku: format URL części i nagłówków magazynu, zachowanie przy 429 na produkcji, wartości limitów produkcyjnych. Nieobsługiwane: `compressionType: TarGz`, ZIP64, `onlyMetadata`.
