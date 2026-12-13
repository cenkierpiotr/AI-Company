# ADR-0054: Konektor publikacji wychodzącej (WordPress, Facebook, LinkedIn, YouTube, SMTP)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: K26 (plan), Z0 (FetchHttpTransport, withRetry, mapHttpError, assertMode, ConnectorManifest), K23 (carrier-inpost: wzorzec out/draft/execute), K24 (SaaS)

## Kontekst

Procesy `marketing-campaign`, `press-release`, `knowledge-publish`, `policies-publish` potrzebują wyjścia dla treści generowanych przez agenty: WordPress (wpisy firmowe), Facebook (posty strony), LinkedIn (posty profilu/firmy), YouTube (wideo po opublikowaniu akceptacji) oraz e-mail. Publikacja jest materialną akcją wobec świata zewnętrznego: pomyłka (duplikat, publikacja bez akceptacji, wyciek sekretu) jest kosztowna i trudna do odwołania. Brak kont testowych: implementacja wyłącznie na dokumentacji publicznej API.

## Decyzja

1. Jeden port `PublishPort { publish(content): PublishReceipt }` i jeden `PublishConnector` (direction `out`), z konfiguracją per kanał (`ChannelConfig`). Tryb domyślny `draft`; `execute` tylko przez `assertMode` z `ModeGates.executeAllowed=true` (fail closed).
2. Szkice są priorytetem bezpieczeństwa: WordPress dostaje `status: "draft"`, Facebook `published: false`, YouTube `status.privacyStatus: "private"`. Nawet w trybie execute konektor nigdy nie publikuje publicznie bez dalszej akceptacji człowieka (przejście szkicu na public leży po stronie człowieka w interfejsie dostawcy).
3. Tryb `draft` buduje pełne żądanie (metoda, ścieżka, nagłówki z sekretami, body) i zapisuje je w pamięci (`drafts`), ale NIE wysyła do sieci. Powtórzenie tym samym kluczem zwraca `reused: true`.
4. Idempotencja w trybie execute po kluczu (jawny `idempotencyKey` albo SHA-256 z kanalu, tytułu, treści, odbiorcy, prywatności), magazyn wstrzykiwany `IdempotencyStore` (domyślnie w pamięci, produkcyjnie Postgres w Z1): dwa razy to samo = jeden POST.
5. Retry POST wyłącznie przy 429 (`withRetry` idempotent: true); przy 4xx/5xx brak powtórki (NoRetry), bo dostawcy nie mają serwerowej idempotencji zapisu i powtórka mogłaby zdublować publikację. Wzorzec identyczny jak carrier-inpost.
6. Autoryzacja wyłącznie z `SecretStore`: WordPress Basic (użytkownik + aplikacyjne hasło), Facebook/LinkedIn/YouTube Bearer w nagłówku `authorization` (nigdy w query string). `RecordingTransport` czyści `authorization` w nagraniach. WordPress wymaga `https`.
7. Kanal `email` nie używa HTTP: dostarcza przez wstrzyknięty `SmtpPort.deliver` (uwierzytelnianie i host poza konektorem), dedup tokem samym magazynem idempotencji.
8. YouTube: walidacja limitów fail-fast przed wysyłką (title max 100, description max 5000, tags max 500 znaków). Upload pliku wideo (resumable, /upload/youtube/v3/videos) jest poza zakresem K26 i czeka na decyzję w Z1.
9. Flaga `ACOS_PUBLISH_ENABLED` w manifeście (`isConnectorEnabled` włącza tylko wartością `1`) i wpis w compose.ts za flagą.
10. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.

## Alternatywy

- SDK poszczególnych dostawców zamiast wspólnego `HttpTransport`: odrzucone, bo `withRetry`/`mapHttpError`/`RecordingTransport` i `assertMode` z SDK dają spójną obsługę 429/5xx, czyszczenie sekretów i bramki trybów.
- Publikacja bezpośrednio publiczna (WordPress status publish): odrzucone, szkic jest bezpieczniejszy; decyzja o publikacji należy do człowieka.
- Retry POST przy 5xx: odrzucone z powodu ryzyka duplikatu (brak serwerowej idempotencji).
- Treść Facebook w query string: odrzucone, treść leci w body JSON (logi ścieżek nie zawierają contentu).
- Wysyłka tokenu w query (access_token): odrzucone, token wyłącznie w nagłówku `authorization`.

## Ryzyka

- Brak testu na żywo; kształt API wzięty z dokumentacji publicznej (odczyt 2026-12-12). W szczególności: wersja protokołu LinkedIn (202611) może się zmieniać co miesiąc, Graph API Facebooka ma wersje (v23.0) i zdeprecjonowane ścieżki.
- YouTube videos.insert wymaga uploadu pliku multimedia na /upload/youtube/v3/videos; same metadane nie tworzą wideo gotowego do odtworzenia. Z1 musi rozstrzygnąć upload resumable.
- idempotencja w pamięci ginie po restarcie procesu: w Z1 magazyn w Postgresie, inaczej restart może zdublować publikację.
- Aplikacyjne hasła WordPress mogą być unieważnione przez administratora bez sygnału w API; 401 mapowane na UNAUTHENTICATED.
- Facebook OAuth 190 / quota YouTube (quotaExceeded, 403) wymagają operacyjnego monitoringu (w Z1): przepełnienie dziennego limitu blokuje cały kanał.
- Sekrety w nagłówkach skrobane przez RecordingTransport, ale same żądania HTTP w dalszym ciągu istnieją w pamięci procesu; kontrola okna (egress window) jest w Z1.
