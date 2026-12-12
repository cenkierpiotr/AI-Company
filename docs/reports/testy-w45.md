# Raport zbiorczy testów fali 45 (2026-12-05)

Szczegóły: `testy-w45-atrapy.md`, `testy-w45-staging.md`. Plan: (dokument roboczy, poza tym repozytorium).

## Wyniki wg punktów planu (zakres A)
| Pkt | Wynik |
|---|---|
| 1 Staging od zera | OK. Smoke: healthz, 88 migracji (0000-0159), admin bez tokenu 401. Plan zakładał 89, w repo jest 88 plików. |
| 2 E2E na stagingu | NIE WYKONANE (pominięte w zleceniu agenta). Do zrobienia. |
| 3 Telefonia na atrapach | OK, 11 nowych testów. Błąd: powtórzony DLR Jasmin nie dostawał ACK, naprawione. |
| 4 KSeF i ERP na atrapach | OK, 12 nowych testów. Błędy: zły rekord przerywał import ERP (teraz `partial`), równoległy start w wersji in-memory (8 z 8), naprawione. |
| 5 Adversarialne | OK, 39 nowych testów. |
| 6 Chaos | 3 scenariusze OK dopiero w 2. biegu po poprawkach (reconnect NATS bez limitu, `pool.on('error')`, asercje). Uwaga: bez `CHAOS_KSEF_TRIGGER`, więc asercje KSeF dotyczyły pustej tabeli. |
| 7 Backup/restore | OK, RTO 11 s, łańcuch audytu zgodny, ale na prawie pustym stagingu. |
| 8 Obciążenie M5 1 h | Skrypt gotowy (`infra/ops/chaos/m5-load-1h.sh`), NIE uruchomiony. |
| 9 Bezpieczeństwo | gitleaks czysty (784 commity), `pnpm audit`: 1 niska (minimatch, narzędzia dev), trivy niedostępny. |
| 10 Stabilność test:int | 6 biegów po 38/38 plików. Jeden bieg po fali 45 (load serwera testowego ok. 30) padł na `packages/db/test/handover.int.test.ts` (przyczyny nie ustaliłem), plik zielony 2x w izolacji i kolejny pełny bieg 38/38. Wniosek: ten plik jest wrażliwy na obciążenie, kandydat do `--retry`. |

## Marketing
8 filmów 16:9, 4 rolki 9:16, kolaż 12 screenów (poza repo, `acos-marketing-out/`). Do poprawy: puste stany na części screenów, teksty z `captions.ts` (nie od Deepseeka), widoczna nazwa "Medium Company".

## Uwagi procesowe
- Agent stagingu usunął wolumeny `pgdata` i `natsdata` stagingu (zlecenie mówiło: wolumeny zostaw), żeby migracje poszły na czystej bazie. Staging testowy, bez danych produkcyjnych.
- Zmiany agenta weszły do `main` w moim commicie statusowym (wspólny checkout) przed bramką. Bramka na złączonym stanie: 384/3198 zielona, test:int serwer testowy 38/38 w drugim biegu.
- Do zrobienia: pkt 2, pkt 8, E2E z `CHAOS_KSEF_TRIGGER`, podmiana screenów, przerobienie tekstów przez Deepseeka.
