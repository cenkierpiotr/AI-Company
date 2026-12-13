# Webhooki przychodzące (webhooks-in)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_WEBHOOKS_IN_ENABLED (włącza tylko `1`; bez niej trasa zwraca 404 `WEBHOOKS_IN_DISABLED`)
Kod: `apps/core/src/webhooks/inbound`

## Źródła
| URL | Co z niego wzięto |
|---|---|
| https://docs.stripe.com/webhooks#verify-manually | `Stripe-Signature: t=..,v1=..`, podpis HMAC-SHA256 z `t.body`, tolerancja znacznika czasu |
| https://docs.github.com/en/webhooks/using-webhooks/validating-webhook-deliveries | `X-Hub-Signature-256: sha256=<hex>`, `X-GitHub-Delivery` |
| https://developers.payu.com/europe/docs/get-started/integration-overview/notifications/ | `OpenPayU-Signature`, skrót(ciało + second key) |
| https://developers.przelewy24.pl/ | `sign` SHA-384 w ciele urlStatus |
Weryfikatory zostały napisane przez poprzedniego agenta (commit a2e857f1) wg tych stron; szczegóły (kolejność pól P24, algorytmy PayU) do potwierdzenia na koncie testowym dostawcy.

## Przepływ żądania
1. `POST /api/v1/webhooks-in/<route>`; parser surowego ciała (Buffer) tylko w tej wtyczce, limit domyślnie 256 KiB (413 powyżej).
2. `SignatureVerifier.verify(headers, rawBody, now)` na bajtach dokładnie jak odebrane; błąd = 401 z kodem powodu, nic nie jest zapisywane.
3. Dedup po `(route, eventId)` z TTL (domyślnie 7 dni); duplikat = 200 `duplicate: true`.
4. Zapis do outboxa (`INSERT INTO outbox`), dopiero potem 200. Awaria zapisu: zwolnienie rezerwacji dedup i 503 (dostawca ponowi).
5. Koperta w outboxie: `route`, `eventId`, `eventType`, `receivedAt`, `bodyBase64`, `taint: 'untrusted'`. Treść nie trafia do promptu agenta bez guardrails.

## Idempotencja
`eventId` z dostawcy (Stripe `id` z ciała, GitHub `X-GitHub-Delivery`, PayU/P24 pola ciała), a przy braku: skrót ciała.

## Uwagi dla Z1
- Migracja `0606_inbound_webhook_dedup.sql` (Z1): `CREATE TABLE inbound_webhook_dedup (route text NOT NULL, event_id text NOT NULL, seen_at timestamptz NOT NULL, expires_at timestamptz NOT NULL, PRIMARY KEY (route, event_id));` oraz okresowe czyszczenie `WHERE expires_at < now()`.
- Podłączenie: `registerInboundWebhookRoutes(app, isInboundWebhooksEnabled(env) ? { registry, handlerDeps: { dedup: new PgDedupStore(db), now: () => clock.now(), enqueue: (subject, envelope) => db.query('INSERT INTO outbox (subject, envelope) VALUES ($1, $2::jsonb)', [subject, JSON.stringify(envelope)]) } } : undefined)`. Uwaga: koperta outboxa jest walidowana przez relay (`PublishableEnvelope`); temat i kształt koperty do dopasowania przy integracji z magistralą (K15/K16 rejestrują trasy i tematy).
- Sekrety weryfikatorów (second key, crc, whsec) wyłącznie z `SecretStore`, nigdy w kodzie.
- Rejestracja tras (`registerInboundWebhook`) dla płatności należy do K15/K16, dla DLR SMS do K20, Meta do K21.

## Wynik
Zbudowane: interfejs i 5 weryfikatorów (a2e857f1), dedup (pamięć + Pg), handler, trasa, rejestr, testy `apps/core/test/webhooks/inbound/inbound.test.ts`, ADR-0030. Niezweryfikowane na żywo.
