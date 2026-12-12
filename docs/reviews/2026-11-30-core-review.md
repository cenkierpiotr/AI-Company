# Review rdzenia: policy (T15), inbox (T16), outbox (T12), audit (T09)

Gałąź `m0/r5-review-policy-inbox`. Zakres: egzekwowanie reguł względem design doca i planu M0. Testy potwierdzające: `apps/core/test/review/core-review.test.ts` (najpierw czerwone, potem poprawka).

## Potwierdzone luki (naprawione)

1. **Allowlista meta a kod produkcyjny.** Relay (dead-letter) emitował klucze `outbox_id`, `attempts`, `error`, a kill-switch `reason` i `was_active`, których nie było w `ALLOWED_META_KEYS`. Z prawdziwym `PgAuditSink` rzuciłoby to wyjątek, cofnęło partię relay i operację kill-switch. Dopisano klucze `outbox_id`, `attempts`, `error`, `was_active`.
2. **PII w meta.** `reason` kill-switcha to wolny tekst (może zawierać e-mail). Przeniesiono do `payload` (tylko HMAC w `payload_hash`). `validateMeta` odrzuca teraz wartości tekstowe ze spacją lub `@`.
3. **Kill-switch globalny w inboxie.** Bramka była warunkowana `rec.agentId`, więc pozycje bez agenta omijały globalne wstrzymanie. Bramka działa zawsze.
4. **Transakcyjność audytu decyzji.** Hook decyzji pisał audyt na osobnym połączeniu, więc rollback decyzji nie cofał audytu (i odwrotnie). `AuditSink.append` przyjmuje `opts.tx`, `PgAuditSink` dołącza do transakcji wywołującego, inbox przekazuje klienta transakcji.
5. **Policy po awarii audytu.** Błąd po `insertProposed` zostawiał intencję w `proposed`. Dodano kompensację do `rejected` i rzucenie błędu dalej.

## Sprawdzone, bez luki

- Agent publikuje tylko `intent.*` i `evt.task.step` (`checkPublishAllowed`), `cmd.*` zablokowane.
- Taint wyliczany w `parseEnvelope`, nie z deklaracji nadawcy.
- Idempotencja decyzji i race przy podwójnym zatwierdzeniu: `FOR UPDATE` plus kontrola stanu w transakcji.
- Migracje 0000-0007 i 0009: kolejność i FK poprawne. Brak 0008 (T22) w tej gałęzi, to oczekiwane (T22 na `m0/integration`).

## Ustalenia do osobnej decyzji (bez zmian kodu)

- Wpis `pii_vault` może zostać osierocony, gdy decyzja zostanie odrzucona (vault zapisywany przed transakcją).
- Decyzja `edit` zachowuje się jak `approve`.
- `PgIntentStore.decide` nie sprawdza `rowCount`.
- Brak ograniczeń DB na przejścia stanów i brak odebrania DELETE dla `app_rw`.
- `instanceDefault` = 1 (L1) jako fail-safe, zachowanie zamierzone.

## Bramki

install, build, typecheck, lint, schemas:check, test:unit (357/357) zielone. Testy `int` wymagają Dockera i nie były uruchamiane.
