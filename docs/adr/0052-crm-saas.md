# ADR-0052: Konektor CRM SaaS (HubSpot CRM v3 + Pipedrive API v2)

- Status: przyjęty (zbudowany wg dokumentacji, niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: plan konektorów IN/OUT (K24), `packages/connectors/crm-saas`, `docs/connectors/crm-saas.md`

## Kontekst
Procesy `sales-lead`, `crm-data-hygiene`, `support-ticket`, `itsm-change` potrzebują zapisów i wejść do CRM SaaS. Plan K24 wskazuje dwa dostawców: HubSpot (CRM v3, OAuth2/private app) i Pipedrive (API v1/v2, token) oraz IN przez webhooki zmian kontaktów. Konektor jest kierunku `both`: OUT (zapisy) tryb domyślnie draft, IN (webhooki) tryb read.

## Decyzja
1. Jeden pakiet `packages/connectors/crm-saas` z portem `CrmOutPort { createContact; createDeal; addNote }` i dwoma klientami OUT (`HubspotConnector`, `PipedriveConnector`) plus atrapą `FakeCrmSaasConnector` i modułem IN (`CrmWebhookInConnector` + weryfikatory `HubspotWebhookVerifier` v3, `HubspotWebhookVerifierLegacy`, `PipedriveWebhookVerifier`).
2. Wykorzystanie wspólnego `HttpTransport`, `assertMode`, `mapHttpError`, `SecretStore` z SDK; stałe `HUBSPOT_API_VERSION='crm-v3'` i `PIPEDRIVE_API_VERSION='v2'`; token z `SecretStore` (`hubspot:app:token`, `pipedrive:api-token`).
3. Tryb draft (domyślny) nie wywołuje sieci: szkic w `drafts` z kluczem idempotencji (sha256 z adapter|metoda|ścieżka|ciało); execute wymaga `executeAllowed` (fail closed), flagi i akceptacji człowieka.
4. IN: weryfikacja podpisu HubSpot v3 `X-HubSpot-Signature-v3` = Base64(HMAC-SHA256(method+uri+body+timestamp)) z tolerancją 5 min i porównaniem w stałym czasie; Pipedrive przez opcjonalne Basic Auth (dostawca nie wysyła podpisu); dedup `InMemoryWebhookDedupStore`; treść oznaczona `taint: 'untrusted'`.

## Konsekwencje
- Brak testu na żywo: brak kont testowych, nic nie wysłano do realnej usługi; fixture'y syntetyczne w kształcie dokumentacji. Pierwsze użycie wymaga porównania z dokumentacją i sandboxu.
- HubSpot i Pipedrive nie wspierają nagłówka idempotency: dedup realizowany lokalnie (drafts) i po stronie webhooka (eventId / meta); w trybie execute wymagany pre-check, aby uniknąć duplikatów u dostawcy.
- Pipedrive nie ma zasobu "contacts": używany zasób `persons` (`/api/v2/persons`). Pipedrive notes: dokumentacja opisuje `POST /api/v1/notes`, pakiet wysyła `POST /api/v2/notes` (do potwierdzenia na żywo).
- Skład podpisu webhooka HubSpot v3 zawiera requestUri, którego brak w module bez trasy; liczony z `POST/<body>/<timestamp>`; do korekty przy integracji z trasą K2.
- Manifest kierunku `both` (pierwszy taki pakiet w planie): loader Z1 musi obsłużyć tryby draft/read/execute w jednym pakiecie.

## Odrzucone alternatywy
- Osobne pakiety HubSpot i Pipedrive: odrzucone, wspólny port OUT i weryfikacja IN; dwa dostawcy różnią się tylko ścieżką i nagłówkiem.
- Salesforce (wzmianka w briefie): odrzucone, API Salesforce (partner API v62+) odróżnia się od tych dwóch; jeśli potrzebne, osobny ADR i pakiet.
- Oficjalne SDK HubSpot/Pipedrive: dodatkowe zależności; wystarczają żądania przez wspólny transport.
- Wymuszanie idempotency-key w nagłówku: odrzucone, dostawcy go nie akceptują; dedup lokalny + webhook.

## Ryzyka
- Drift ścieżek i konwencji HubSpot/Pipedrive (np. notes v1 vs v2, brak requestUri w podpisie webhooka): wymaga przeglądu przy pierwszym użyciu na żywo.
- Brak idempotency u dostawcy: duplikat w trybie execute możliwy; mitacja pre-checkem i dedupem webhooka.
- Limity (HubSpot okna 10 s, Pipedrive 2 s; 429 z `Retry-After`): z `Retry-After` mapowane na RATE_LIMITED; pomijanie 429 grozi 403 (Pipedrive/Cloudflare).
- Treść nieufna z webhooków: ograniczona długością i `sanitizeText`; nigdy do promptu bez guardrails.
