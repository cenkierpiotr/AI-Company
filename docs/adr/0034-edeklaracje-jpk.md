# ADR-0034: e-Deklaracje i JPK (edeklaracje, jpk)

- Status: przyjęty
- Data: 2026-12-12
- Powiązane: ADR-0025, `docs/connectors/edeklaracje.md`, `docs/connectors/jpk.md`

## Kontekst

Składanie deklaracji i JPK istniało tylko jako porty z atrapami. Potrzebny jest realny transport do bramek MF (e-Deklaracje SOAP, JPK REST/Azure), który nie zdubluje złożenia przy retry i nie obchodzi akceptacji człowieka.

## Decyzja

1. Dwa niezależne konektory: `HttpEdeklaracjaConnector` (SOAP 1.1 WE-WY v2.4, endpoint `/uslugi/dokumenty`) i `HttpJpkConnector` (REST v4.0, trzykrokowa wysyłka InitUploadSigned, PUT blob, FinishUpload). Porty publiczne bez zmian.
2. Generacja treści: JPK_V7M(3) z ksiąg (`buildJpkV7m3`, stawki 0/5/8/23, kwoty groszowe, kontrola sum); sekcja Deklaracja (minOccurs=0) nie jest generowana, deklarację VAT-7 liczy i składa księgowy poza systemem. Dla e-Deklaracji gotowy XML formularza dostarczy proces `authority-filing`; pakiet waliduje tylko korzeń `Deklaracja` i `DaneAutoryzujace`. JPK_V7K(3), CIT i podział > 60 MB poza zakresem (`TOO_LARGE`).
3. Podpis przez wstrzyknięte interfejsy (`DocumentSigner`, `MetadataSigner` XAdES); klucze tylko w `SecretStore`, certyfikat nigdy w kodzie. Bibliotekę podpisu wybiera i podłącza Z1. Tryb `authData` (bez podpisu) dla e-Deklaracji wymaga `DaneAutoryzujace`.
4. Idempotencja: `FilingLedger`/`JpkLedger` per `draftId`. Wysyłka nie jest powtarzana automatycznie (5xx/timeout = `OUTCOME_UNKNOWN`, blokada do sprawdzenia przez człowieka); retry tylko dla operacji odczytu (requestUPO, Status) i PUT bloba (idempotentny). Po odrzuceniu 4xx rekord usuwany, poprawiona treść może być złożona.
5. Pakowanie JPK bez zależności: własny minimalny ZIP (deflate), AES-256-CBC PKCS#7, klucz RSA MF z dokumentacji bramki; skróty SHA-256/MD5 zgodnie ze specyfikacją.
6. Stałe wersji: `API_VERSION` w obu pakietach, adresy bramek jako stałe (`GATE_PROD_URL`, `GATE_TEST_URL`).

## Konsekwencje

- Złożenie wymaga trybu execute, `decisionRef` i `approvedBy`; tryb draft = zero sieci.
- Brak testu na żywo: konektory zbudowane wg dokumentacji, pierwsza realna wysyłka tylko na środowisku testowym MF za zgodą.
- Walidacja pełna XSD po stronie MF (odrzucenie 4xx wraca jako `REJECTED`); lokalna walidacja tylko strukturalna.
- Trwały ledger musi być podpięty przez Z1 (Postgres); w pamięci ryzyko podwójnego złożenia po restarcie procesu w trakcie `sending`.

## Odrzucone alternatywy

- Wysyłka JPK sesją wsadową: brak potrzeby dla miesięcznego V7M, trudniejsza kontrola idempotencji.
- Walidacja XSD po stronie ACOS: koszt zależności, a MF waliduje autorytatywnie.
- Automatyczne ponowienie wysyłki po 5xx: ryzyko podwójnego złożenia deklaracji; świadomy wybór blokady zamiast retry.
