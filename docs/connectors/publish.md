# publish (publikacja wychodząca)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_PUBLISH_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), execute (tylko z bramką executeAllowed)
Procesy: marketing-campaign, press-release, knowledge-publish, policies-publish
Wersja API: WordPress REST wp/v2 | Facebook Graph v23.0 | LinkedIn 202611 | YouTube Data API v3 | SMTP

Wszystkie sendy wychodzące są domyślnie szkicami: WordPress dostaje `status: draft`, Facebook `published: false`, YouTube `privacyStatus: private`. Nawet tryb execute nie publikuje niczego publicznie bez dalszej akceptacji człowieka.

## Źródła
| URL | Data odczytu | Co z niej wzięto |
|---|---|---|
| https://developer.wordpress.org/rest-api/reference/posts/ | 2026-12-12 (z wiedzy, nie pobrano) | POST /wp-json/wp/v2/posts, pole status (draft), Basic auth z aplikacyjnym hasłem, odpowiedź id/link |
| https://developers.facebook.com/docs/pages-api/posts | 2026-12-12 (z wiedzy, nie pobrano) | POST /{page-id}/posts, pole published=false (szkic strony), uprawnienia pages_manage_posts, odpowiedź id |
| https://learn.microsoft.com/en-us/linkedin/marketing/community-management/shares/posts-api | 2026-12-12 | POST /rest/posts, nagłówki LinkedIn-Version i X-Restli-Protocol-Version 2.0.0, pola author/commentary/visibility/distribution/lifecycleState, odpowiedź 201 z nagłówkiem x-restli-id, kody MISSING_FIELD/INVALID_URN_TYPE |
| https://developers.google.com/youtube/v3/docs/videos/insert | 2026-12-12 (z wiedzy, nie pobrano) | POST /youtube/v3/videos?part=snippet,status, snippet.title max 100 znaków, snippet.description max 5000 znaków, status.privacyStatus (private/public/unlisted), upload pliku na /upload/youtube/v3/videos |
| https://developers.google.com/youtube/v3/determine_costs-quotas | 2026-12-11 | Koszt quota: videos.insert 160 jednostek, limit dzienny 10000 jednostek |
| Protokół SMTP (RFC 5321/5322) | wiedza ogólna | kanal email przez wstrzyknięty SmtpPort (bez HTTP) |

## Endpointy i uwierzytelnianie
| Kanał | Endpoint | Uwierzytelnianie |
|---|---|---|
| wordpress | POST {siteUrl}/wp-json/wp/v2/posts | HTTP Basic (uzytkownik + aplikacyjne haslo z SecretStore) |
| facebook | POST https://graph.facebook.com/{wersja}/{page-id}/posts | Bearer token strony w naglowku (nigdy w query) |
| linkedin | POST https://api.linkedin.com/rest/posts | Bearer + naglowki LinkedIn-Version: 202611, X-Restli-Protocol-Version: 2.0.0 |
| youtube | POST https://www.googleapis.com/youtube/v3/videos?part=snippet,status | Bearer (OAuth 2.0, scope youtube.upload) |

Kanał `email` nie używa HTTP: dostarcza przez wstrzyknięty port SMTP (`SmtpPort.deliver`), aby poza HTTP wydzielić uwierzytelnianie i host. Nagłówki autoryzacji nigdy nie trafiają do nagrań (RecordingTransport czyści authorization/cookie/x-api-key) i nie wędrują w query string. WordPress wymaga adresu https.

## Limity i kody błędów
| Kanał | Limit |
|---|---|
| YouTube | title max 100 znaków, description max 5000 znaków, tags max 500 znaków; quota: videos.insert 160 jednostek, dzienny limit 10000 jednostek |
| LinkedIn | bez jawnych limitów znaków w Posts API; 429 TOO_MANY_REQUESTS |
| Facebook | osobny bucket limitów dla każdej strony; 429 z nagłówkiem retry-after |
| WordPress | bez jawnych limitów; rest_invalid_param przy złych polach |

Walidacja limitów YouTube odbywa się przed wysyłką (fail fast). Statusy HTTP mapowane przez `mapHttpError`: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN (quotaExceeded), 404 NOT_FOUND, 429 RATE_LIMITED (czeka po Retry-After), 5xx UNAVAILABLE.

## Idempotencja
Klucz idempotencji: jawny `idempotencyKey` albo wyliczony SHA-256 (kanał, tytuł, treść, odbiorca, prywatność). Magazyn `IdempotencyStore` (domyślnie w pamięci; produkcyjnie tabela w Postgresie w Z1). Drugie wywołanie tym samym kluczem zwraca poprzedni paragon z `reused: true` bez wysyłki. Zapis (POST) powtarzany wyłącznie przy 429 (zadanie odrzucone bez skutku); przy 4xx/5xx brak powtórki, ponieważ API nie ma serwerowej idempotencji (duplikat publikacji byłby skutkiem ubocznym).

## Nieufna treść
Tytuł i treść pochodzą od agentów wewnętrznych (trusted); przed wysyłką wymagana w Z1 sanitizacja znaków sterujących oraz ostrożne cytowanie HTML w WordPressie. Odpowiedzi dostawców parsowane są ostrożnie (JSON.parse w try/catch, ref worst-case, url null). Treści zewnętrzne nie wędrują do promptów.

## Mapowanie na port ACOS
`PublishPort.publish(content): PublishReceipt`. Paragon zawiera kanał, ref dostawcy (id/urn/message-id), url publikacji, status drafted/published i flagę reused. Dodano `createPublishConnector()` z FetchHttpTransport (timeout 20 s, host bazowy per kanał) i trybem domyślnym draft.

## Fixture'y
Syntetyczne odpowiedzi w kształcie dokumentacji (test/fixtures/responses.json): WordPress post draft z id/link, Facebook id postu, LinkedIn nagłówek x-restli-id (urn:li:share), YouTube video z privacyStatus private; błędy: WordPress rest_invalid_param, Facebook OAuthException 190, LinkedIn MISSING_FIELD, YouTube quotaExceeded i badRequest. Każda sekcja ma pole _url z źródłem i datą odczytu.

## Uwagi dla Z1
Wpis w compose.ts za flagą. Do rozstrzygnięcia w Z1: (1) upload pliku wideo na /upload/youtube/v3/videos (resumable upload) - obecny konektor wysyła metadane bez multimediów; (2) produkcyjny magazyn IdempotencyStore w Postgresie; (3) sanitizacja treści HTML w WordPressie; (4) weryfikacja Basic auth z aplikacyjnym hasłem na żywo; (5) Facebook: scheduled_publish_time dla planowanych postów (10 min do 30 dni). Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.

## Wynik
K26 zbudowane: `PublishConnector` (kanały wordpress/facebook/linkedin/youtube/email, tryb draft domyślny, execute z bramką executeAllowed, idempotencja po kluczu, retry tylko na 429, brak retry na 4xx/5xx zapisów) + `createPublishConnector()` z FetchHttpTransport per kanał + `FakePublishConnector`. 24 testy PASS (draft bez sieci, execute per kanał z bramką, idempotencja jeden POST, mapowanie 400/401/403/429/500, limity YouTube fail-fast, nagranie bez sekretów, SMTP bez duplikatów), build tsc bez błędów. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo.
