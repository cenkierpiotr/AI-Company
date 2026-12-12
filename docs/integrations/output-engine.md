# Output Engine: webhooki wychodzące i adaptery SaaS (W9)

Wyjście na zewnątrz zawsze przechodzi przez bramki (ADR-0013, ADR-0023): domyślnie tryb draft, allowlista, zatwierdzenie człowieka, audyt. Podpis i decyzje wyłącznie człowiek (agent dostaje 403 / `FORBIDDEN`).

## 1. Webhooki wychodzące

Kod: `apps/core/src/webhooks/*`, migracja `packages/db/migrations/0450_webhooks.sql`, trasy `/api/v1/webhooks/*` (tylko rola `admin`).

Przepływ:
1. `POST subscriptions` `{event, url}`: rejestracja jako `pending`. Zdarzenie dokładne (`invoice.created`), z wildcardem (`invoice.*`) lub `*`. Sekret podpisu zwracany jeden raz (nie jest przechowywany, wyprowadzany z `ACOS_WEBHOOK_SIGNING_KEY` i id subskrypcji).
2. `POST subscriptions/activate` `{id}`: aktywuje człowiek inny niż autor (kontrola także w CHECK bazy). `disable` wyłącza.
3. `WebhookService.emit(event, eventId, data)` (wywoływane przez moduły): dla aktywnych pasujących subskrypcji tworzy dostawy w `webhook_deliveries` (outbox). Tryb `draft`: status `draft`, nic nie wychodzi. Tryb `live`: status `queued`. Idempotencja po `(subscription, eventId)`.
4. `POST run-due`: wysyła wymagalne dostawy (w trybie draft lub bez klucza zwraca `skipped`). `POST deliveries/release` zwalnia szkic do kolejki (człowiek, tryb live). Harmonogram cykliczny wywołujący `runDue()` to osobny krok (wywołanie trasy lub pętla w index.ts), nie dodano timera.
5. Retry: 5xx, 408, 429, błąd sieci: backoff wykładniczy 30 s * 2^(n-1), maks. 1 h, maks. 6 prób; potem DLQ (`dead`). Pozostałe 4xx to błąd trwały, od razu DLQ. `POST deliveries/requeue` (człowiek) przywraca z DLQ.

Podpis (nagłówki): `X-Acos-Timestamp` (sekundy UNIX), `X-Acos-Signature: v1=<hex>` gdzie hex = HMAC-SHA256(sekret, `<timestamp>.<body>`), `X-Acos-Event`, `X-Acos-Delivery-Id` (do deduplikacji u odbiorcy). Podpis liczony przy każdej próbie ze świeżym znacznikiem. Odbiorca powinien odrzucać znacznik starszy niż 5 minut (`verifySignature`, tolerancja 300 s) i porównywać podpis w stałym czasie.

Allowlista: `ACOS_WEBHOOK_ALLOWED_HOSTS` (po przecinku; `host` dokładny lub `*.domena` tylko subdomeny). Domyślnie pusta = nic nie wychodzi. Dodatkowo: tylko https na porcie domyślnym, bez danych logowania w URL, bez hostów prywatnych/lokalnych i literałów IPv6 (ochrona SSRF), bez podążania za przekierowaniami, limit czasu 10 s. Allowlista sprawdzana przy rejestracji i przy każdej wysyłce (zmiana ENV działa od razu; dostawa do niedozwolonego hosta ląduje w DLQ). Wysyłka rozwiązuje DNS, waliduje każdy adres (prywatne, loopback, metadata, CGNAT blokowane) i przypina połączenie do zwalidowanego adresu (ochrona przed DNS rebinding).

Scheduler: przy `ACOS_WEBHOOKS_ENABLED=1` core co 15 s woła `runDue` (`WebhookRunLoop`). Claim dostaw jest atomowy (`FOR UPDATE SKIP LOCKED` + leasing 5 min w `next_attempt_at`), więc wiele instancji nie wysyła tej samej dostawy dwa razy; po awarii w trakcie wysyłki dostawa wraca po leasingu (at-least-once, odbiorca deduplikuje po nagłówku `x-acos-delivery-id`).

Audyt (`webhook.*`): subscription.created/rejected/activated/disabled, delivery.drafted/queued/released/sent/retry/dead/requeued. Bez treści ładunku, bez sekretu i bez ścieżki URL (tylko host). Lista dostaw nie zwraca ciała ładunku. Kolumna `webhook_deliveries.body` jest na allowliście tekstu bez PII: emitujący moduł przekazuje w `data` wyłącznie identyfikatory i dane firmowe, nigdy danych osobowych jawnie.

### ENV

| Zmienna | Znaczenie | Domyślnie |
|---|---|---|
| `ACOS_WEBHOOKS_ENABLED` | `1` włącza moduł (trasy zwracają 409 `WEBHOOKS_DISABLED` gdy wyłączony) | wyłączony |
| `ACOS_WEBHOOK_MODE` | `live` odblokowuje wysyłkę | `draft` |
| `ACOS_WEBHOOK_ALLOWED_HOSTS` | allowlista hostów | pusta |
| `ACOS_WEBHOOK_SIGNING_KEY` | klucz główny sekretów (min. 32 znaki; SecretStore/ENV, nigdy w repo) | brak (nie da się rejestrować ani wysyłać) |

Compose i `docs/operator` nie zostały zmienione: wpisy ENV do dodania przez operatora.

## 2. Adaptery SaaS (SDK konektorów)

Pakiet `packages/connectors/saas` (`@acos/connector-saas`), konektory `out` z `assertMode`: domyślnie `draft` (budują żądanie, zapisują szkic w `drafts`, nic nie wysyłają, idempotentnie po hashu). `execute` wymaga `gates.executeAllowed=true`. Host i dane dostępowe zapewnia `HttpTransport` (token z SecretStore przez `token()`); błędy HTTP mapowane na Actionable Error. Testy używają `FakeSaasTransport` (bez sieci).

- `ChatNotifyAdapter` (styl Slack/Teams incoming webhook): limit 4000 znaków, blokada wzmianek masowych (`@channel`, `@here`, `@everyone`).
- `GenericRestAdapter`: tylko POST/PUT, ścieżka musi mieścić się w `allowedPathPrefixes` (pusta lista = nic), bez `..`, `//`, schematu; limit 100 kB.
- `SheetsAppendAdapter` (styl Google Sheets `values.append`): walidacja id i zakresu A1, limity 500 wierszy x 50 kolumn, ochrona przed formula injection (apostrof przed `=`, `+`, `-`, `@`).

Adaptery realnych dostawców (OAuth, konkretne API) powstają po decyzji użytkownika (ADR-0013 p. 5); wzorce służą jako szablon.

## 3. Poza zakresem W9

Klienci MCP (wywołania zewnętrznych serwerów MCP) i pełne integracje SaaS z OAuth nie są częścią tej fali. Podpis dokumentów i decyzje biznesowe pozostają po stronie człowieka (ADR-0014).
