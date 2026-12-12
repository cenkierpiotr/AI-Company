# Mapa kontroli zgodności M2 (warstwa organizacyjna)

Status: szkic
Data: 2026-12-01
Dowód zbiorczy: `tests/e2e/m2-org.test.ts`

| Funkcja | Ryzyko | Kontrola techniczna | Podstawa | Dowód |
|---|---|---|---|---|
| 1. Osoby i agenty | agent jako przełożony człowieka | agent nie może być `manager_id`, AGENT_MANAGER_FORBIDDEN, test statyczny | RODO art. 22, AI Act art. 14 | m2-org.test.ts |
| 2. Akredytacja agenta | zadanie dla agenta bez akredytacji | AGENT_NOT_ACCREDITED, rejestr systemów AI | AI Act art. 14 | m2-org.test.ts |
| 3. Delegacja | zbyt długi łańcuch, delegacja na agenta | max 2 ogniwa, tylko człowiek, wygasanie, audyt `delegation.created` | RODO art. 32, AI Act art. 14 | m2-org.test.ts |
| 4. Zespoły | nadmiar uprawnień | uprawnienia zespołu = przecięcie, agent ograniczony manifestem | RODO art. 25, 32 | m2-org.test.ts |
| 5. Komunikacja wewnętrzna | pętle i lawina wiadomości | causation_depth (sufit 5), wstrzymanie wątku, incydent, alert | RODO art. 32 | m2-org.test.ts |
| 6. ChatOps | zatwierdzenie nie tego, co widać; powtórzenie kodu | `payload_hash`, kod jednorazowy 10 min, WebAuthn powyżej progu | RODO art. 32, AI Act art. 14 | m2-org.test.ts |
| 7. Batch inbox | masowe zatwierdzanie treści niezaufanych | tylko taint trusted, limit 20, 5% losowo do decyzji pojedynczej, audyt na pozycję | RODO art. 32, AI Act art. 14 | m2-org.test.ts |
| 8. Handover | wyciek danych, dziedziczenie zatwierdzania | tylko UUID, agent bez dziedziczenia | RODO art. 5 ust. 1 lit. c, art. 25 | m2-org.test.ts |
| 9. Anty-BEC | podmiana rachunku, podszycie | kwarantanna, IBAN jako SHA-256, kanał zwrotny z rejestru | RODO art. 32 | m2-org.test.ts |
| 10. Zegar incydentów | przekroczenie terminu UODO | 72 h, termin ustawowy niepauzowany ciszą nocną | RODO art. 33 | m2-org.test.ts |

## Ograniczenia i otwarte punkty

- Testy Postgres/RLS, pełny WebAuthn i emulacja Pixel 7 uruchamiane na serwerze testowym (w pliku testu oznaczone `ACOS_DELL`).
- Kolejka powiadomień działa tylko w pamięci.
- Losowanie 5% w batch pokrywają testy jednostkowe, E2E sprawdza wykluczenie taint i audyt.
- Dokument jest szkicem, nie potwierdza zgodności.

## Sposób weryfikacji

- `pnpm test:e2e` dla każdej zmiany w M2.
- Przegląd wpisów audytu `delegation.created` i `inbox.approval.decided`.
- Akceptacja po przeglądzie otwartych punktów.
