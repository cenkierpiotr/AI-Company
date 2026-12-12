# ADR-0003: Crypto-shredding i szyfrowanie kopertowe

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

Dane osobowe (PII) mogą leżeć wyłącznie w `pii_vault`, zaszyfrowane kluczem danej osoby. Prawo do usunięcia danych realizujemy przez zniszczenie klucza (crypto-shredding), bo usuwanie wierszy z kopii zapasowych i logów jest zawodne.

## Decyzja

- **Algorytm:** AES-256-GCM. Format szyfrogramu pola: `0x01 | nonce(12) | ciphertext | tag(16)`. Nonce losowy 96 bit przy każdym szyfrowaniu (test na 10 000 szyfrowań).
- **Klucze:** DEK per osoba (`subject_keys`), owinięty (wrap) kluczem KEK pobranym z `SecretStore`. Owinięty DEK: `nonce | ciphertext | tag`, AAD = `subject_id|key_id`.
- **AAD pola:** `subject_id|key_id|field`. Szyfrogram nie da się przenieść do innej osoby ani innego pola.
- **SecretStore:** interfejs; implementacja dev to SOPS + age (plik JSON `{nazwa: base64}`), implementacja w pamięci dla testów. KEK nigdy nie trafia do logów (test przechwytujący logger); logi zawierają wyłącznie identyfikatory.
- **Rotacja KEK:** rewrap DEK pod nowy KEK (`rotateKek`), bez zmiany `key_id` i bez przeszyfrowania danych. Rekord zapamiętuje `kek_id`, więc stare i nowe KEK współistnieją do końca rotacji.
- **Zniszczenie klucza:** `shred(subjectId)` zeruje `wrapped_key` (NULL), ustawia `destroyed_at` i zapisuje wpis do `shred_log` w audycie (`subject_id`, `key_id`, czas). Operacja jest idempotentna. Po niej odczyt i zapis zwracają `SUBJECT_SHREDDED` z Actionable Error.
- **Kopie zapasowe:** odtworzenie z kopii musi ponownie zastosować `shred_log` (ponowne zerowanie `wrapped_key` osób z wpisem). Kopie offline kluczy osoby są usuwane w cyklu retencji kopii (patrz M0-T20). Do czasu wygaśnięcia retencji kopii zniszczenie jest skuteczne logicznie, a w pełni fizycznie po cyklu retencji.

## Konsekwencje

- `pii_vault` zachowuje wiersze po shreddingu, ale są nieodczytywalne.
- Utrata KEK oznacza utratę wszystkich DEK, dlatego KEK podlega kopii w SecretStore z osobną procedurą odtwarzania.
- GCM wymaga unikalnych nonce na klucz; przy bardzo dużej liczbie szyfrowań na jedną osobę (rzędu 2^32) należy rotować DEK.
