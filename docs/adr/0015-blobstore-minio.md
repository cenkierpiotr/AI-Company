# ADR-0015: BlobStore na MinIO z szyfrowaniem kopertowym i retencją

- Status: zaakceptowany (M5-T01)
- Data: 2026-12-01
- Uwaga o numerze: plan M5 nazywa ten ADR "0013", ale numer 0013 jest już zajęty (org-identity-channels), a 0014 zarezerwowano dla podpisu elektronicznego (M5-T06). Dlatego plik ma numer 0015.

## Kontekst

Dokumenty i pisma (M5-T02, M5-T06) wymagają trwałego przechowywania plików, objętego kopią zapasową, retencją, legal hold i crypto-shreddingiem (ADR-0003). Postgres nie jest właściwym miejscem na duże pliki.

## Decyzja

1. Aplikacja używa wyłącznie interfejsu `BlobStore` (`put/get/delete/head/setLegalHold/list`). Klient MinIO/S3 wolno zaimportować tylko w `packages/storage/src/minio-adapter.ts`; pilnuje tego test statyczny.
2. Adapter MinIO przyjmuje wąski interfejs `ObjectClient` (put, get, stat, replaceMetadata, remove, list). Testy używają atrapy; cienką fasadę nad SDK dopisujemy przy wdrożeniu, bez zmiany adaptera.
3. Szyfrowanie kopertowe robi `EncryptedBlobStore` nad dowolnym adapterem: DEK per blob, a dla blobów z PII DEK jest kluczem osoby (`subject_keys`). Zniszczenie klucza osoby czyni jej bloby nieodczytelnymi, a wiersze `blobs` zostają z flagą `shredded`.
4. Retencja i legal hold są egzekwowane w adapterze (nie tylko w S3 Object Lock), więc zachowanie jest identyczne dla adaptera pamięciowego i MinIO. `delete` zwraca `RETENTION_LOCKED` z Actionable Error. Trigger w bazie dubluje regułę dla wierszy `blobs`.
5. Rejestr `blobs` (migracja 0126) trzyma sumę SHA-256 jawnej treści; w magazynie leży wyłącznie szyfrogram.
6. MinIO działa w profilu Compose `docs`: limity `cpus`/`mem_limit`, wolumen `minio-data`, brak portów publicznych, dane logowania jako Docker secrets.
7. Kopia: `backup.sh` z `MINIO_ALIAS` robi `mc mirror` do `blobs-<data>/`, manifest sum obiektów i zrzut rejestru `blobs`. `restore-test.sh` weryfikuje manifest oraz obecność obiektu dla każdego niezniszczonego wiersza. Sumę jawnej treści weryfikuje `BlobStore.get` (`INTEGRITY_FAILED`).

## Ścieżka wyjścia na S3

Interfejs `ObjectClient` odpowiada operacjom S3, więc przejście na AWS S3 lub inny magazyn zgodny z S3 to nowa fasada klienta i zmiana konfiguracji. Interfejs `BlobStore` i kod aplikacji się nie zmieniają.

## Konsekwencje

- Atrapa klienta nie wykrywa różnic zachowania prawdziwego MinIO; test integracyjny z Dockerem (profil `docs`) pozostaje do uruchomienia tam, gdzie Docker jest dostępny.
- Kopia blobów jest zaszyfrowana kluczami z `subject_keys`, więc kopia kluczy (age) jest warunkiem odczytu odtworzonych blobów.
- Lustro bucketu rośnie z danymi; retencja kopii (`RETENTION_DAYS`) obejmuje katalogi `blobs-*`.
