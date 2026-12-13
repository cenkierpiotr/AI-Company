# Odbiór poczty IMAP (imap-in)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_IMAP_IN_ENABLED (włącza tylko `1`)
Tryby: read (jedyny dozwolony dla kierunku `in`, wymusza `assertMode`)
Procesy: p2p (faktury), sales-lead (lead), support-ticket (zgłoszenie)
Wersja API: IMAP4rev1 (RFC 3501), `API_VERSION = 'IMAP4rev1/RFC3501'`

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.rfc-editor.org/rfc/rfc3501#section-2.3.1.1 | 2026-12-12 | UIDVALIDITY: para (UIDVALIDITY, UID) jest unikalna; zmiana wartości unieważnia zapamiętane UID |
| https://imapflow.com/docs/api/imapflow-client/ | 2026-12-12 | `new ImapFlow({host, port, secure, auth, logger})`, `connect()`, `getMailboxLock()`, `mailbox.uidValidity` (BigInt), `fetch(range, query, {uid: true})`, `logout()` |
| https://nodemailer.com/extras/mailparser | 2026-12-12 | `simpleParser`: `messageId`, `from`/`to` (`value[]` z `name`, `address`), `subject`, `text`, `html`, `date`, `attachments[]` (`filename`, `contentType`, `content`, `size`) |

Weryfikacja wyników wyszukiwania: wszystkie trzy pozycje odczytane ze stron źródłowych, nie z modelu AI.

## Endpointy i uwierzytelnianie
- Protokół IMAP przez TLS (domyślnie port 993, `secure: true`); logowanie loginem i hasłem (hasło aplikacji) z `SecretStore` pod nazwą z `MailboxAccount.secretName`. Hasło nie trafia do logów ani do zdarzeń. `logger: false` w ImapFlow, by biblioteka nie logowała komend LOGIN.
- Skrzynka otwierana w trybie tylko do odczytu (`readOnly: true`): konektor nie kasuje, nie oznacza jako przeczytane, nie przenosi.
- OAuth2 (XOAUTH2) dla Gmail/Microsoft: poza zakresem K1 (ImapFlow wspiera `auth.accessToken`; do dodania razem z `OAuth2Client` z SDK).

## POP3
Nie zaimplementowano. POP3 (RFC 1939) nie ma UIDVALIDITY ani folderów; używałoby `UIDL` i usuwania po pobraniu, co koliduje z zasadą "tylko odczyt". Decyzja i uzasadnienie w ADR-0029. Port `MailboxPort` pozwala dodać klienta POP3 bez zmian reszty.

## Limity i błędy
Adnotacja: brak HTTP, test 429 nie dotyczy (protokół IMAP).
IMAP nie ma kodów HTTP, więc `mapHttpError` nie ma zastosowania. Mapowanie na Actionable Error:
| Sytuacja | Kod |
|---|---|
| odmowa logowania (`AUTHENTICATIONFAILED`) | UNAUTHENTICATED |
| limit połączeń/przepustowości po stronie serwera (np. `[LIMIT]`, "too many connections") | RATE_LIMITED (retry po 30 s) |
| błąd sieci, timeout, rozłączenie | UNAVAILABLE |
Limity własne: maks. 100 wiadomości na jedno odpytanie, maks. rozmiar załącznika (domyślnie 10 MB; większe pomijane z adnotacją w `skippedAttachments`), maks. rozmiar wiadomości (domyślnie 25 MB, większe pomijane i raportowane).

## Idempotencja
- Identyfikator zdarzenia: `mail:<accountId>:<uidValidity>:<uid>`; ten sam mail opublikowany dwa razy daje jeden skutek (wydawca deduplikuje po `eventId`).
- Checkpoint (UIDVALIDITY + ostatni UID) zapisywany dopiero po opublikowaniu wszystkich zdarzeń z partii (at-least-once + dedup). Awaria między publikacją a zapisem checkpointu = ponowna publikacja z tymi samymi `eventId`.
- Zmiana UIDVALIDITY: pobranie od UID 1; duplikaty odcina dedup po `Message-ID` (klucz `messageId` w zdarzeniu `dedupKey`).

## Nieufna treść
Każdy `InboundMail` ma `taint: 'untrusted'`. Zdarzenie `evt.mail.received` niesie `taint: 'untrusted'`, metadane załączników (nazwa, mime, rozmiar, sha256) bez bajtów i treść do dalszej obróbki wyłącznie przez ścieżkę guardrails. Konektor nie interpretuje treści (test z treścią zawierającą polecenia: treść niezmieniona, poziom zaufania nie podniesiony).

## Mapowanie na port ACOS
- `MailboxPort.poll(account, since)` zwraca `InboundMail[]`.
- `ImapPoller.runOnce(accounts, now)`: flaga, okno `isWithinPollingWindow` (cisza nocna 19:00-06:55), checkpoint, publikacja `evt.mail.received` z `purpose` (lead | ticket | invoice).
- `invoiceIngestArgs(mail)` zwraca argumenty dla istniejącego `ingestImapMessage` (`p2p/ingest/imap.ts`) bez zmiany jego API.
- Checkpointy: tabela `imap_checkpoints` (migracja `packages/db/migrations/0605_imap_checkpoints.sql`), `PgImapCheckpointStore`.

## Fixture'y
Testy używają komunikatów zbudowanych z przykładów składni RFC 5322/2045 oraz struktur z dokumentacji mailparser (URL i data w komentarzach plików testowych). Żadnego połączenia z serwerem poczty.

## Uwagi dla Z1
- Zależności do instalacji: `imapflow`, `mailparser`, `@types/mailparser` (dopisane do `package.json` pakietu); kod ładuje je dynamicznie, testy ich nie wymagają.
- Pakiet testowany z ręcznie utworzonymi dowiązaniami `node_modules/@acos/*` (bez `pnpm install`); Z1 powinien wykonać `pnpm install`.
- Do wpisania w `module-flags.ts`: `ACOS_IMAP_IN_ENABLED`; w `compose.ts`: fabryka `createImapPoller(...)` (lazy, tylko przy fladze) oraz harmonogram wywołujący `runOnce` co kilka minut. Konfiguracja skrzynek (`MailboxAccount[]`) z ustawień instancji.
- Migracja `0605_imap_checkpoints.sql`: brak kolizji numeru względem main (sprawdzone w Z1).
- Adapter dla `apps/core/src/p2p/ingest/imap.ts` to czysta funkcja `invoiceIngestArgs`; plik w `apps/core` nie był modyfikowany.

## Wynik
- Zrobione: port `MailboxPort`/`ImapMailbox`, `ImapPoller`, magazyny checkpointów (pamięć, Postgres), adaptery imapflow/mailparser (dynamiczne, bez testów automatycznych), `invoiceIngestArgs`, manifest, migracja 0605, ADR-0029.
- Testy: 25 zielonych (`vitest run packages/connectors/imap-in/test`). `tsc` build niesprawdzony (serwer testowy był przeciążony); do sprawdzenia przez Z1 po `pnpm install`.
- Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
