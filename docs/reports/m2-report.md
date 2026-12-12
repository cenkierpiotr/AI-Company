# Raport końcowy M2 do decyzji Go/No-Go

Data: 2026-11-30. Status: do decyzji użytkownika. Decyzję zapisuje użytkownik w `docs/reports/m2-go.md` (plik jeszcze nie istnieje).

## 1. Streszczenie

Zadania T01-T14 oraz luki A-B, G1-G6 oraz H1 (okablowanie MCP access/catalog, commit `7482268`) są zmergowane do `main`. Ostatnia bramka jednostkowa fali 4: 1362 testy zielone (commit `5c81df0`). W środowisku agenta nie było Dockera, więc testy integracyjne, E2E na urządzeniu, seria E2E 10 razy z rzędu i migracje na prawdziwej bazie nie zostały uruchomione. Nie ma logu dogfoodingu M2 (jest tylko `docs/dogfood/m1-log.md`), więc metryki jakości i ekonomii z master planu są niezmierzone.

## 2. Zakres T01-T14

| Zadanie | Opis | Dowód w repo |
|---|---|---|
| T01 | Model osób, stanowisk i jednostek, zakaz agenta jako przełożonego | migracje `0002_org.sql`, `0021_org_ext.sql` |
| T02 | Karty stanowiskowe i RACI jako dane | moduł org, testy |
| T03 | Akredytacja agentów, manifest `max_autonomy`, degradacja po odrzuceniach, bramka awansu | migracja 0023 |
| T04 | Zastępstwa i delegowanie zatwierdzania | migracja 0024 |
| T05 | Komunikacja wewnętrzna, limit `causation_depth`, wykrywanie pętli | migracja 0025 |
| T06 | Zespoły projektowe | migracja 0026 |
| T07 | PWA i ChatOps, kody potwierdzeń z `payload_hash`, WebAuthn | ADR-0010, migracja 0027 |
| T08 | Batch approvals wg reguł deterministycznych | migracja 0028 |
| T09 | Handover spraw | migracja 0029 |
| T10 | Tool pruning, MCP Resources i Prompts per agent | filtr wg karty, podpięcie w `http.ts` |
| T11 | Brand Kit, papeteria, nieusuwalna stopka AI | migracja 0031 |
| T12 | Anty-BEC, rejestr dostawców, kwarantanna | migracja 0036 |
| T13 | Rejestr incydentów z zegarem 72 h, retencja logów, szablon zgłoszenia UODO | migracja 0033 |
| T14 | E2E M2 (in-memory) i dokumenty zgodności | `tests/e2e/m2-org.test.ts`, `rodo-m2.md`, `ai-act-art14-m2.md`, `m2-control-map.md` |

## 3. Luki

Domknięte po falach B-C: luki A i B (zespoły i delegacje, ChatOps/batch/handover) oraz G1-G6 w fali 4.

| Luka | Domknięcie |
|---|---|
| G1 | Podpięcie filtra tool pruning w `http.ts` |
| G2 | Brand labeling |
| G3 | Rejestr dostawców BEC |
| G4 | `PgPurger` i dzienny `RetentionJob` (migracja 0037) |
| G5 | `PgNotificationQueue` (migracja 0038), web-push, rejestracja WebAuthn |
| G6 | UI zespołów i uprawnień |
| H1 | Podpięcie access/catalog (SkillRegistry) w composition rootcie, fail closed, e2e i test int `skillManifest` |

Pozostaje: weryfikacja opisana w sekcji 4, brak logu dogfoodingu M2, niezmierzone metryki jakości i ekonomii.

## 4. Czego nie zweryfikowano (brak Dockera)

| Element | Stan |
|---|---|
| Testy `*.int.test.ts` (Postgres, NATS) | napisane, nieuruchomione |
| E2E PWA na emulacji Pixel 7 | nieuruchomione |
| E2E `m2-org` 10 razy z rzędu | nieuruchomione (E2E in-memory zielone jednorazowo w bramce) |
| Migracje 0021-0038 na prawdziwej bazie | niesprawdzone |
| ACL NATS (M1-T04) dla nowych subjectów M2 (komunikacja wewnętrzna, ChatOps) | skrypt `infra/nats/test/acl.int.test.sh` nieuruchomiony, brak potwierdzenia, że konta w `accounts.conf` pokrywają subjecty M2 |

## 5. Lista do weryfikacji na serwerze testowym

1. `pnpm install --frozen-lockfile` (nie równolegle z build).
2. `pnpm build`, `pnpm typecheck`, `pnpm lint`.
3. `pnpm test:unit`, `pnpm schemas:check`.
4. Testy integracyjne z Dockerem (Postgres, NATS).
5. E2E M2 10 razy z rzędu, w tym PWA.
6. Migracje 0001-0038 i 0100 na czystej bazie.
7. Zielone CI na runnerze `[self-hosted, dell-ci]`.
8. Stan tabeli `processors` (DPA), powiązany z bramką G2 M3.

## 6. Kryteria Go/No-Go M2 (Definition of Done planu M2)

| Kryterium | Stan wg repo | Do potwierdzenia |
|---|---|---|
| Zadania zielone w CI na `[self-hosted, dell-ci]`, E2E 10/10 | testy jednostkowe zielone lokalnie | przebieg CI i seria E2E na serwerze testowym |
| Trigger blokujący agenta jako przełożonego | zakaz w modelu org (T01), test statyczny w planie T14 | test na prawdziwej bazie |
| Brak auto-awansu autonomii | bramka awansu (T03, migracja 0023) | test w CI |
| Limit `causation_depth` skuteczny | implementacja T05, test pętli | test integracyjny na serwerze testowym |
| Rejestr incydentów i retencja logów 6 miesięcy | T13 (0033), `PgPurger` (0037) | migracje i job na czystej bazie |
| Metryki dogfoodingu (jakość, ekonomia, bezpieczeństwo) | niezmierzone | pomiar wg master planu, sekcja 5 |

## 7. Rekomendacja

Warunkowe Go po pozytywnej weryfikacji z sekcji 5 na serwerze testowym. To rekomendacja, decyzja należy do użytkownika.

## 8. Decyzja

Decyzję zapisuje użytkownik w `docs/reports/m2-go.md`.
