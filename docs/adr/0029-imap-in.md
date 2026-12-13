# ADR-0029: Odbiór poczty IMAP (imap-in)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0028, `docs/connectors/imap-in.md`

## Kontekst

Leady, zgłoszenia i faktury przychodzą mailem. Istniejący `p2p/ingest/imap.ts` przyjmuje tylko gotowy tekst, bez pobierania poczty, checkpointów i oznaczania treści jako nieufnej.

## Decyzja

1. Konektor `in`, tryb `read`, flaga `ACOS_IMAP_IN_ENABLED` (włącza tylko `1`). Skrzynka otwierana tylko do odczytu: bez kasowania, oznaczania i przenoszenia.
2. Checkpoint (UIDVALIDITY + ostatni UID) w tabeli `imap_checkpoints` (migracja 0605), zapis dopiero po publikacji zdarzeń: at-least-once, dedup po `eventId` `mail:<konto>:<uidValidity>:<uid>`. Zmiana UIDVALIDITY = pełna resynchronizacja.
3. Każda wiadomość ma `taint: 'untrusted'`; zdarzenie `evt.mail.received` niesie metadane załączników (sha256) bez bajtów.
4. Polling tylko w oknie `isWithinPollingWindow` (cisza nocna).
5. Biblioteki `imapflow` i `mailparser` za interfejsami `ImapSessionFactory` i `MimeParser`, ładowane dynamicznie.
6. POP3 nie jest implementowany: brak UIDVALIDITY i folderów, usuwanie po pobraniu kłóci się z zasadą tylko odczytu. Port `MailboxPort` pozwala dodać go później.

## Konsekwencje

- Logika w pełni testowalna bez serwera poczty. Brak testu na żywo; adaptery imapflow/mailparser nie są objęte testami automatycznymi.
- OAuth2 (XOAUTH2) dla Gmail/Microsoft pozostaje do dodania.

## Odrzucone alternatywy

- Oznaczanie przeczytanych po pobraniu: zmienia stan cudzej skrzynki.
- Checkpoint w pamięci: utrata po restarcie, ponowne przetwarzanie całej skrzynki.
