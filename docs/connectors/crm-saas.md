# CRM SaaS (HubSpot CRM v3, Pipedrive API v2)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (IN: webhooki; OUT: zapisy)
Flaga: ACOS_CRM_SAAS_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny, OUT), read (IN), execute (tylko przez bramkę `executeAllowed` i `decisionRef`)
Procesy: sales-lead, crm-data-hygiene, support-ticket, itsm-change
Wersja API: HubSpot CRM `crm-v3` (objects), Pipedrive `v2` (okresowo też v1 dla notes)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://developers.hubspot.com/docs/api/crm/contacts | 2026-12-12 | `POST /crm/v3/objects/contacts`, properties (email/firstname/lastname/phone), Bearer |
| https://developers.hubspot.com/docs/api/crm/deals | 2026-12-12 | `POST /crm/v3/objects/deals`, struktura properties |
| https://developers.hubspot.com/docs/api/crm/engagements | 2026-12-12 | `POST /crm/v3/objects/engagements/notes` (nie ma generycznego objects/activities) |
| https://developers.hubspot.com/docs/api/marketing-webhooks/validating-requests | 2026-12-12 | `X-HubSpot-Signature-v3` = Base64(HMAC-SHA256(method+uri+body+ts)), `X-HubSpot-Request-Timestamp`, tolerancja 5 min, porównanie w stałym czasie |
| https://developers.pipedrive.com/docs/api/core-api/persons | 2026-12-12 | `POST /api/v2/persons` (Pipedrive nie ma "contacts"; zasób nazywa się persons) |
| https://developers.pipedrive.com/docs/api/core-api/deals | 2026-12-12 | `POST /api/v2/deals` (title, person_id) |
| https://developers.pipedrive.com/docs/api/core-api/notes | 2026-12-12 | `POST /api/v1/notes` (content + deal_id/person_id); v2 partial: `POST /api/v2/notes` |
| https://developers.pipedrive.com/docs/guides/getting-started/webhooks | 2026-12-12 | Webhooki Pipedrive NIE mają nagłówka podpisu; autentyczność tylko przez opcjonalne Basic Auth (http_auth_user/password); payload: event, meta.webhook_id, meta.id, meta.action, meta.timestamp_micro |

## Endpointy i uwierzytelnianie
OUT (tryb draft domyślnie; execute tylko z bramką):
- HubSpot: `POST /crm/v3/objects/contacts`, `/objects/deals`, `/objects/engagements/notes`; nagłówek `Authorization: Bearer <token>`; token w `SecretStore` jako `hubspot:app:token`; host `https://api.hubspot.com`.
- Pipedrive: `POST /api/v2/persons`, `/api/v2/deals`, notes (v2); nagłówek `x-api-token` (dokumentacja: value to pojedynczy token; NIE `X-API-KEY`); host company-specific (podawany w baseUrl transportu); token w `SecretStore` jako `pipedrive:api-token`.

IN (tryb read):
- HubSpot v3: weryfikacja `X-HubSpot-Signature-v3` HMAC-SHA256 Base64; skład podpisu per dokumentacja to metoda + requestUri + ciało + timestamp. W pakiecie pełny requestUri nie jest dostępny (brak trasy HTTP), więc podpis liczony jest z `POST/<ciało>/<ts>`; to założenie do potwierdzenia na żywo (patrz Ryzyka w ADR).
- Pipedrive: weryfikacja Basic Auth (o ile skonfigurowano http_auth_user/password na webhooku); bez podpisu (dostawca go nie wysyła).

## Limity i kody błędów (mapowanie przez mapHttpError)
- HubSpot: limity w oknach 10 s i dziennych (np. prywatne aplikacje ~100-250 zapytań/10 s zależnie od planu); 429 z `Retry-After` i nagłówkami `X-HubSpot-RateLimit-*`; 400/401/403/404/409 standardowo.
- Pipedrive: ~20-120 zapytań na 2 s zależnie od planu; 429 przy wyczerpaniu dziennego budżetu; ignorowanie 429 grozi 403 od Cloudflare.
- Mapowanie: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (z retry_after_ms), 5xx UNAVAILABLE.

## Idempotencja
Żaden z dostawców nie wspiera nagłówka idempotency (potwierdzone brakiem w dokumentacji, 2026-12-12). Klucz idempotencji liczony lokalnie (sha256 z adapter|metoda|ścieżka|ciało); identyczne wywołanie = jeden wpis w `drafts`. Duplikaty po stronie dostawcy muszą być wychwycone webhookiem IN (dedup po eventId) lub bulk-checkiem przed wysyłką w trybie execute.

## Nieufna treść
Zdarzenia z webhooków (kontakty, zlecenia) są oznaczane `taint: 'untrusted'` i nie trafiają do promptu agenta bez guardrails. `sanitizeText` usuwa znaki sterujące i ogranicza długość (max 4000).

## Mapowanie na port ACOS
`CrmOutPort { createContact; createDeal; addNote }`, implementacje: `HubspotConnector`, `PipedriveConnector`, `FakeCrmSaasConnector`. IN: `CrmWebhookInConnector.process(headers, rawBody)` -> weryfikacja -> dedup (InMemoryWebhookDedupStore) -> sink z taint untrusted. Procesy: `sales-lead` (lead z webhooka -> adaptacja -> zapis w CRM), `crm-data-hygiene` (odczyt nowych kontaktów -> agent -> człowiek decyduje o scaleniu), `support-ticket` (webhooki o kontaktach/komunikacji), `itsm-change` (zmiany statusu zlecenia w CRM).

## Fixture'y
Syntetyczne (wartości wymyślone, kształt z dokumentacji): webhook HubSpot (eventId, subscriptionType, portalId, occurredAt), webhook Pipedrive (event, meta.webhook_id, meta.id, action, timestamp_micro). Bez kont testowych, nic nie wysłano do realnej usługi.

## Uwagi dla Z1
- Testy wymagają symlinków workspace (`node_modules/@acos`); utworzyłem je ręcznie jak w pozostałych pakietach, pełny stan przywróci `pnpm install`.
- Wpięcie do `compose.ts` za flagą `ACOS_CRM_SAAS_ENABLED`; manifest w `src/manifest.ts`, kierunek both z trybami draft/read/execute (pierwszy pakiet both; loader Z1 musi to obsłużyć).
- HubSpot i Pipedrive nie wspierają nagłówka idempotency; w trybie execute dedup musi być po stronie zapisu (webhook IN + pre-check), gdyż żaden nagłówek nie jest wysyłany do API.
- Notatki idą na Pipedrive notes v2 (dokumentacja wymienia też v1); ścieżka może wymagać korekty na żywo (patrz ADR-0052).
- Salesforce (wzmianka w briefie) nie wdrożony: oderwane API (v62+, partner API), poza zakresem K24; jeśli potrzebne, osobny ADR i klucz `crm-salesforce`.

## Wynik
Zbudowany wg Szablonu S1-S6: pakiet `packages/connectors/crm-saas` (port OUT, weryfikatory IN, atrapa), 22 testy kontraktowe PASS, build/tsc bez błędów. Manifest, ADR-0052. Status: zbudowany wg dokumentacji, niezweryfikowany na żywo. Nic nie wysłano do realnych usług. Commit: szukaj po tytule "K24: konektor crm-saas" w historii gałęzi feat/konektory-in-out.
