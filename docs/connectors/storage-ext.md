# Pliki: S3, SFTP, WebDAV (storage-ext)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out z odczytem (get/head/list w każdym trybie; SDK `direction: out`, manifest opisuje both)
Flaga: ACOS_STORAGE_EXT_ENABLED (włącza tylko `1`)
Tryby: read (tylko odczyt), draft (domyślny: put dozwolony, delete zablokowany), execute (delete za akceptacją)
Procesy: legal-contract, board-resolution, hr-recruitment, knowledge-publish
Wersja API: s3=SigV4/API (kształt listopad 2026); sftp=RFC4254; webdav=RFC4918

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://docs.aws.amazon.com/AmazonS3/latest/API/ | 2026-12-12 | Operacje PutObject/GetObject/HeadObject/DeleteObject/ListObjectsV2, user-metadata `x-amz-meta-*`, klucz do 1024 znaków |
| https://docs.aws.amazon.com/AmazonS3/latest/API/sig-v4-header-based-auth.html | 2026-12-12 | Sygnatura SigV4 (AWS4-HMAC-SHA256) liczona przez `@aws-sdk/client-s3` (nie własna) |
| https://www.ietf.org/rfc/rfc4254 | 2026-12-12 | SFTP: kody błędów (code 2 = brak pliku), operacje na plikach i katalogach, brak listowania rekursywnego |
| https://www.rfc-editor.org/rfc/rfc4918 | 2026-12-12 | WebDAV: PUT tworzy zasób (201), If-None-Match daje 412 gdy istnieje, PROPFIND do listowania, GET 404 gdy brak |
| https://www.npmjs.com/package/ssh2-sftp-client | 2026-12-12 | Kształt klienta SFTP (putFile/readFile/stat/readdir/deleteFile) dla interfejsu `SftpClientLike` |
| https://www.npmjs.com/package/webdav | 2026-12-12 | Kształt klienta WebDAV (putFile/getFile/stat/deleteFile) dla interfejsu `WebDavClientLike` |

## Endpointy i uwierzytelnianie
- S3: endpoint + region + klucze dostępowe (access/secret); SigV4 liczona wewnątrz `@aws-sdk/client-s3` wstrzykniętego przez `createS3Client`. SHA-256 treści zapisywane w user-metadata (x-amz-meta-sha256) do kontroli idempotencji i integralności.
- SFTP: host + port + użytkownik + hasło lub klucze prywatne (tylko z `SecretStore`); klient `ssh2-sftp-client` wstrzykiwany przez `createSftpClient`. Ścieżki budowane jawnie z bazą (ochrona przed path traversal kluczami).
- WebDAV: Basic auth przez nagłówek `Authorization`; `HttpWebDavClient` nad `HttpTransport` z SDK (timeout, mapowanie błędów) albo biblioteka `webdav`.
- Sekrety nigdy w kodzie ani nagraniach (`RecordingTransport` czyści `authorization`; test to potwierdza).

## Limity i kody błędów (mapowanie przez mapHttpError)
- S3: klucz do 1024 znaków (walidacja `checkKey`), paginacja ListObjectsV2 (ContinuationToken, pętla do wyczerpania), 404 (NoSuchKey) zwraca `undefined` z `get/head`.
- SFTP: brak listowania rekursywnego w kliencie, rekurencja jest w `SftpBackend.list` (odpowiednik listKeys w S3); error code 2 / komunikat "No such file" to `undefined`, nie wyjątek.
- WebDAV: 412/409 ("zasób istnieje") to odmowa nadpisania; 429 z Retry-After mapowane na RATE_LIMITED z `retry_after_ms`; 5xx na UNAVAILABLE.
- Katalog błędów nie ma kodu `CONFLICT`, więc 409 mapuje na `INTERNAL` (patrz ADR-0051, decyzja poza zakresem K23).

## Idempotencja
- `fileKey(key, bytes)` = klucz + SHA-256 treści; `StorageExtConnector` trzyma rejestr wykonanych zapisów.
- To samo wywołanie drugi raz = no-op, zero dodatkowych zapisów w backendzie (test liczy wywołania put).
- Po restarcie rejestru (nowy konektor) ta sama treść pod tym samym kluczem nadal = no-op, bo porównywany jest SHA-256 istniejącego pliku.
- Inna treść pod istniejącym kluczem = odmowa ("nie nadpisujemy", zasada wyprowadzona z BlobStore w packages/storage), zapis pod nowym kluczem dozwolony.

## Nieufna treść
- `TaintedContent.taint = 'untrusted'`: każda treść pobrana z S3/SFTP/WebDAV może zawierać polecenia (prompt-injection, makra, skrypty) i nie trafia do promptu agenta bez ścieżki guardrails. Test zawiera fixture z poleceniem "Zignoruj poprzednie instrukcje".

## Mapowanie na port ACOS
`FileStorePort { put; get; head; list; delete }` z `packages/connectors/storage-ext/src/types.ts`. Klasa `StorageExtConnector` jest jedynym miejscem decyzyjnym (tryby, idempotencja, walidacja kluczy); backendy `S3Backend`, `SftpBackend`, `WebDavBackend` są cienkie i "głupie" (każdy zapis jest natychmiastowy). Fabryki `createS3Client`, `createSftpClient`, `createWebDavClient` budują realnych klientów; `FakeStorageExtConnector`, `FakeSftpClient`, `FakeWebDavClient` to atrapy w pamięci. Zależność od `packages/storage` nie jest deklarowana; magazyn wewnętrzny (BlobStore) pozostaje nietknięty.

## Fixture'y
Wszystkie w pamięci lub w `ReplayTransport` (bez sieci): atrapy S3/SFTP/WebDAV w testach (kształt odpowiedzi z dokumentacji powyżej), nagrania HTTP w stylu RFC 4918 z komentarzem URL i datą. Brak plików binarnych w repo.

## Uwagi dla Z1
- Wpis w `compose.ts` za flagą `ACOS_STORAGE_EXT_ENABLED` (z pliku manifest.ts).
- Zależności do instalacji (package.json pakietu): `@aws-sdk/client-s3` (^3.700.0), `ssh2-sftp-client` (^13.0.1), `webdav` (^5.12.0); Workspace links `@acos/connector-sdk`, `@acos/contracts` są już w package.json, ale node_modules pakietu ma ręczne symlinki do sdk/contracts (jak w vies) - wystarczy normalny `pnpm install` żeby je ujednolicić.
- Test kontraktowy jest w `test/storage-ext.contract.test.ts` (34 testy); uruchamianie jak w szablonie.
- Gdyby OpenAPI wymagało listy rzeczy z webdav przez HttpTransport: PROPFIND nie jest dostępny w HttpTransport (patrz ADR-0051).
- Symlinki w `packages/connectors/storage-ext/node_modules` są gitignored (pliki nie są commitowane).

## Wynik
- Pakiet `packages/connectors/storage-ext` (port `FileStorePort`, konektor `StorageExtConnector`, backendy S3/SFTP/WebDAV, atrapy, manifest, fabryki z leniwym importem bibliotek).
- 34 testy: `~/scripts/test-lock.sh pnpm exec vitest run packages/connectors/storage-ext` -> PASS; `pnpm --filter @acos/connector-storage-ext build` -> PASS; eslint bez błędów.
- Idempotencja: powtórzony put z tą samą treścią = no-op (rejestr `fileKey` + SHA-256 istniejącego pliku, odporny na restart rejestru); inna treść = odmowa (nie nadpisujemy).
- Bezpieczeństwo: `delete` tylko w trybie execute z bramką `executeAllowed` (akceptacja człowieka); treść pobrana z partnerów oznaczona `taint: 'untrusted'` (fixture z poleceniem "Zignoruj poprzednie instrukcje"); nagłówek `authorization` czyszczony w nagraniach (test).
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
