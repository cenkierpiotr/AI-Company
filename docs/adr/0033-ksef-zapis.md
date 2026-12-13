# ADR-0033: KSeF zapis (ksef-write)

- Status: przyjęty
- Data: 2026-12-12
- Powiązane: ADR-0025, `docs/connectors/ksef-write.md`

## Kontekst

Wysyłka faktur FA(3) do KSeF 2.0 istniała tylko jako port z atrapą. Potrzebny jest realny transport, który nie zdubluje faktury przy retry i nie obchodzi akceptacji człowieka.

## Decyzja

1. `HttpKsefWriteTransport` realizuje sesję interaktywną online: otwarcie, wysyłka zaszyfrowanej faktury, odpytywanie statusu, UPO, zamknięcie w `finally`.
2. Uwierzytelnianie i szyfrowanie wstrzykiwane przez interfejsy (`KsefAuthedRequester`, `KsefSessionCrypto`); w produkcji implementowane przez `ksef-read`. Brak nowej zależności.
3. Idempotencja: klucz `ksefIdempotencyKey`, pamięć wyniku w transporcie oraz wykrywanie duplikatu przez KSeF (status 440 zwraca oryginał, `reused=true`). Retry tylko dla operacji bezpiecznych.
4. Walidacja strukturalna FA(3) przed wysyłką (`checkFa3Structure`); pełny XSD sprawdza KSeF. Schemat dołączony jako fixture.
5. Offline24, awaryjny i korekta techniczna przez `offlineMode` i `hashOfCorrectedInvoice`. Korekta merytoryczna pozostaje osobną fakturą (`ALREADY_CORRECTED`).
6. Stała `KSEF_WRITE_API_VERSION` = 2.11.0, nagłówek `x-error-format: problem-details` w każdym żądaniu.

## Konsekwencje

- Wysyłka nadal wymaga trybu execute, `decisionRef` i zatwierdzenia człowieka; cisza nocna 19:00-06:55 bez zmian.
- Brak testu na żywo: konektor jest zbudowany wg dokumentacji i niezweryfikowany; pierwsza realna wysyłka tylko w środowisku testowym MF za zgodą.
- Brak pełnej walidacji XSD po stronie ACOS: część błędów wyjdzie dopiero jako odrzucenie KSeF.

## Odrzucone alternatywy

- Własny walidator XSD w zależnościach: duży koszt, a KSeF i tak waliduje autorytatywnie.
- Sesja wsadowa: niepotrzebna dla pojedynczych faktur, trudniejsza idempotencja.
