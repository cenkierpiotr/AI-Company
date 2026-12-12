# Review bezpieczeństwa: crypto, privacy, guardrails (2026-11-30)

Gałąź: `m0/r1-review-crypto`. Zakres: `packages/crypto`, `packages/guardrails` oraz warstwa privacy.
Uwaga: osobny pakiet `packages/privacy` nie istnieje. Logika privacy (pii_vault, subject_keys, shred_log) leży w `packages/db/src/repos/pii-vault.ts`; przejrzano ją pod kątem użycia API crypto.

Metoda: TDD. Commit 1 zawiera czerwone testy (`review-2026-11-30.test.ts` w obu pakietach), commit 2 poprawki. Naprawiono wyłącznie błędy potwierdzone czerwonym testem.

## Potwierdzone błędy (naprawione)

| ID | Waga | Opis | Poprawka |
|----|------|------|----------|
| K1 | wysoka | `SubjectKeys.getOrCreate` bez serializacji: dwa równoległe wywołania dla nowego podmiotu tworzyły dwa DEK, drugi `put` nadpisywał pierwszy (InMemory) albo kończył się błędem unikalności (Postgres). W wariancie InMemory dane zaszyfrowane pierwszym DEK stawały się nieodwracalnie nieczytelne. | Mapa operacji w toku per podmiot |
| K2 | wysoka | `rotateKek` działał na migawce `list()`. Shred w trakcie rotacji był cofany: `update({...r})` przywracał `destroyedAt = null` i nowo opakowany klucz (złamanie crypto-shreddingu). | Ponowny odczyt rekordu tuż przed zapisem, pominięcie zniszczonych |
| K3 | średnia | Brak zerowania DEK po użyciu w `encryptField`/`decryptField`; KEK pobrany z SecretStore nigdy nie był zerowany. | `fill(0)` w blokach finally (DEK, KEK stary i nowy) |
| K5 | wysoka | `SopsAgeSecretStore.load` traktował każdy błąd `readFile` jako brak pliku. Przy EACCES/EISDIR kolejny `set` zapisywał pusty magazyn z jednym sekretem i kasował pozostałe KEK. | Tylko ENOENT oznacza pusty magazyn |
| K6 | wysoka | Równoległe `set()` w `SopsAgeSecretStore`: cykl odczyt-zmiana-zapis bez blokady gubił sekrety (lost update), wspólny plik `.tmp`. Dodatkowo EPIPE na stdin podprocesu kończył się nieobsłużonym wyjątkiem. | Kolejka serializująca, obsługa błędu stdin |
| G1 | średnia | `guardInput` sprawdzał limit rozmiaru przed NFKC. NFKC potrafi powiększyć tekst wielokrotnie (np. U+FDFA do 18 znaków), więc limit można obejść. | Dodatkowa kontrola po normalizacji |
| G2 | niska | `findExtraKey` używał `k in p`, co widzi właściwości prototypu: dodatkowe pola `constructor`, `toString`, `hasOwnProperty` nie były wykrywane jako pola spoza schematu. | `Object.hasOwn` |
| G3 | średnia | `maskPii` przy nakładających się trafieniach (np. zewnętrzny detektor Presidio w M1) cofał kursor i wypisywał zamaskowany fragment ponownie, czyli wyciek PII w wyjściu. | Pomijanie/skracanie nakładek |

## Sprawdzone i bez błędu

- Nonce: losowe 96 bit z `randomBytes` na każde szyfrowanie, brak licznika ani stałych wartości. Test K4 potwierdza odrzucenie złego nonce i skróconego tagu jako `DECRYPT_FAILED`.
- AAD: koperta wiąże `subjectId|keyId|field`, opakowanie DEK wiąże `subjectId|keyId`. Podmiana pola, klucza lub podmiotu psuje uwierzytelnienie.
- Timing: porównanie tagu wykonuje OpenSSL w stałym czasie, brak własnych porównań sekretów. Błędy deszyfrowania są ujednolicone (`DECRYPT_FAILED`).
- Logi: logger dostaje tylko `subjectId`, `keyId`, `kekId`, liczby. Brak materiału kluczowego. Komunikat błędu sops ucięty do 300 znaków (stderr sops nie zawiera sekretów).
- Shred po zniszczeniu: `getOrCreate` dla zniszczonego podmiotu rzuca `SUBJECT_SHREDDED`, nie tworzy nowego klucza.
- Zakres `PiiVaultRepo`: zapis i odczyt wyłącznie przez `encryptField`/`decryptField`.

## Zalecenia (niezmienione, poza zakresem poprawek)

1. AAD z separatorem `|` jest teoretycznie niejednoznaczne, gdy `subjectId` lub `field` zawierają `|`. Praktyczne ryzyko niskie (klucz podmiotu inny, `keyId` to UUID), a zmiana AAD łamie zgodność istniejących szyfrogramów. Przy następnej wersji koperty (VERSION 0x02) użyć kodowania z prefiksem długości lub walidować znaki.
2. `aesGcmEncryptWithNonce` jest eksportowany z indeksu pakietu (pułapka powtórnego użycia nonce). Rozważyć wycofanie z `index.ts`, testy importują bezpośrednio z pliku.
3. Postgres: `PgSubjectKeyRepo.update` powinien być warunkowy (`WHERE destroyed_at IS NULL`), bo ponowny odczyt w `rotateKek` zawęża, ale nie eliminuje wyścigu shred/rotacja między instancjami. Podobnie `put` w wielu procesach (przegrany dostaje błąd unikalności, powinien ponowić odczyt).
4. `shred` zapisuje zniszczenie, a potem shred_log; awaria między krokami zostawia zniszczony klucz bez wpisu. Rozważyć jedną transakcję w implementacji Pg.
5. Limit losowych nonce GCM: około 2^32 szyfrowań na jeden DEK (DEK jest per podmiot, więc nierealne). Zapisać w ADR.
6. Zerowanie `Buffer` w JS jest działaniem best-effort (kopie w GC, pamięć podprocesu sops). `SOPS_AGE_KEY_FILE` przekazywany razem z całym `process.env`, rozważyć minimalne env dla podprocesu.
