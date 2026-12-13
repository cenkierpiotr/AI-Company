# ADR 0051: Pliki: S3, SFTP, WebDAV (konektor storage-ext)

Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
Nowy pakiet `packages/connectors/storage-ext` implementuje port `FileStorePort { put; get; head; list; delete }` dla trzech systemow plikow: S3 (kompatybilne; sygnatura SigV4 liczona przez wstrzykniety klient `@aws-sdk/client-s3`), SFTP (RFC 4254; klient wstrzykniety przez interfejs `SftpClientLike`) oraz WebDAV (RFC 4918; przez `HttpTransport` z SDK albo biblioteke `webdav`). Idempotencja i zasada "nie nadpisujemy" sa egzekwowane w jednym miejscu, w `StorageExtConnector`, przez porownanie SHA-256 tresci (`fileKey`); backendy zostaja cienkie. `delete` jest dostepne tylko w trybie `execute` z bramka `executeAllowed` (akceptacja czlowieka). Tresc pobrana z systemow partnerskich jest oznaczana jako `taint: 'untrusted'`.

## Alternatywy
- Rozszerzenie istniejacego `packages/storage` (BlobStore z retencja i crypto-shreddingiem): odrzucone, bo port retencyjny ma lokalna semantyke (legal hold, subjectId), ktora nie istnieje w obcych systemach partnerskich.
- Idempotencja rozproszona po backendach S3/SFTP/WebDAV: odrzucone, bo trzy implementacje tej samej reguly ryzykuja rozjazd zachowan; jedna warstwa jest latwiejsza do przetestowania wspolnym kontraktem.
- Wlasna implementacja SigV4 bez SDK: odrzucona, bo sygnatura AWS wymaga pelnej kaskady skrotow i latwo o dryf wobec dokumentacji; SDK liczy ja w okreslonym przez AWS ksztalcie.

## Ryzyka
- Brak testu na zywo: ksztalt odpowiedzi S3 (Metadata, ListObjectsV2), listowanie rekursywne SFTP (klient nie ma operacji list-recursive, rekurencja jest w backendzie) i PROPFIND w WebDAV wymagaja potwierdzenia na realnym koncie (tylko za zgoda).
- `HttpWebDavClient.list` zwraca pusta liste (PROPFIND nie jest w HttpTransport); pelne listowanie w WebDAV wymaga biblioteki `webdav` (po instalacji przez Z1) albo rozszerzenia HttpTransport o PROPFIND (decyzja dla Z0/Z1).
- `mapHttpError` nie ma kodu `CONFLICT`: status 409 ("zasob istnieje") mapuje na `INTERNAL`; rozroznienie wymaga wpisu w katalogu bledow `@acos/contracts` (poza zakresem K23).
- Zaleznosci `@aws-sdk/client-s3`, `ssh2-sftp-client`, `webdav` sa wpisane do package.json pakietu, ale nie sa zainstalowane w worktree (zadania K* nie robia `pnpm install`); kod jest testowalny bez nich dzieki wstrzyknjeciom interfejsow, a install zrobi Z1.

## Konsekwencje
- Jeden wspolny kontrakt testowy dla trzech backendow (S3, SFTP, WebDAV) i jedna bramka trybu execute dla usuwania plikow.
- Biblioteki sa ladowane leniwie (dynamiczny import w fabrykach), wiec build i testy nie wymagaja zainstalowanych zaleznosci.
