# Otwarcie produkcji z agentami: host i checklista (09.12.2026)

## Host
Zalecenie: zostajemy na serwerze testowym (instancja `acos-prod`, `127.0.0.1:3110`, `/srv/acos/prod`). Anna ma NO-GO (load ok. 13, malo RAM). LH.pl odpada jako host kontenerow Compose z NATS i Postgresem (hosting wspoldzielony). serwer testowy ma kopie off-site (GDrive, age x3, podpisany manifest) i udany drill RTO 17 s. Ryzyko: wspolne zasoby z innymi uslugami serwera testowego (load bywa wysoki), wiec ciezkie joby tylko w oknie 06:55-19:00.

## Stan na 09.12.2026 (zweryfikowany na prod)
| Pozycja | Stan |
|---|---|
| Kill switch, cztery oczy dla `critical` | wdrozone (0596, 0597, 0598), uprawnienia sprawdzone |
| Kopie, off-site, podpis manifestu, drill | wdrozone, RTO 17 s |
| Alert o zatrzymanych zadaniach | regula `KillSwitchEngagedLong` + `infra/ops/killswitch-metric.sh` (do podpiecia timerem) |
| Agenci | 1 agent (`medium`), `agent_accreditations` = 0 |
| DPA z dostawcami LLM (`processors`) | 0 wpisow |
| Progi M5 | domyslne (decyzja uzytkownika) |

## Do wykonania przez uzytkownika przed pierwszym realnym agentem (dane prawne, agent ich nie zna)
1. Akredytacja agenta w `agent_accreditations` (kto zatwierdza, zakres).
2. Wpisy w `processors`: nazwa dostawcy LLM, `dpa_signed_at`, kraj, zakres, podstawa transferu.
3. Podpiecie timera dla `killswitch-metric.sh` co 10 min w godzinach 07:00-18:50 i Alertmanagera (obecnie brak).
4. Zadanie 6: haslo admina z `/root/prod-install.log` i usuniecie logu, wlasny `client_id` rclone.

## Auto-akredytacja agentow (decyzja uzytkownika 09.12.2026)
Akredytacja moze dziac sie automatycznie wg przelacznika instancji, bez recznego nadawania przez admina. **Domyslnie jest WYLACZONA** (zmiana 09.12.2026: opcjonalne integracje startuja jako OFF, wlacza je admin).
- Wlaczenie: panel `Ustawienia > Przelaczniki` (przelacznik `auto_accreditation`) albo `PUT /api/settings/features/auto_accreditation` z `{"enabled": true}` (tylko rola admin, zmiana audytowana jako `settings.feature.changed`). Cache odczytu ok. 30 s.
- `ACOS_AUTO_ACCREDIT` w `app.env` moze tylko WYMUSIC wylaczenie (`0` albo wartosc inna niz `1`); nigdy nie wlacza. Brak wiersza w bazie = wylaczone.
- Wyzwalacz: aktywacja agenta zatrudnionego przez AI HR po zatwierdzeniu czlowieka (`ai_hr.agent_activated`). Rowniez powtorka zatrudnienia (idempotentna).
- Zakres: wszystkie AKTYWNE skille z manifestu agenta (`agent_manifests.skill_version_ids` = `skills.id`, `skills.status = 'active'`). Skille nieaktywne (draft/retired) sa pomijane.
- `accredited_by` = konto czlowieka, ktory zatwierdzil zatrudnienie (FK do `user_accounts`; brak aktywnego konta = brak akredytacji).
- Audyt: `agent.accreditation.granted` z `trigger: auto_policy` (po jednym wpisie na skill). Akredytacje i audyt zatwierdzaja sie w jednej transakcji; awaria cofa oba. Sama aktywacja agenta jest osobna operacja (awaria auto-akredytacji nie cofa zatrudnienia, trafia jako `ai_hr.auto_accreditation_failed`; nadrabia to backfill).
- Zawieszonych akredytacji (guard/degradacja) auto nie cofa i nie nadaje ponownie.

### Wyjatek bezpieczenstwa: agent `critical`
Agent z `agents.risk_class = 'critical'` NIGDY nie dostaje akredytacji automatycznie. Zostaje reczna akredytacja admina (`accreditAgent`) razem z czterema oczami kill switcha (0596-0598).

### Backfill istniejacych agentow (jednorazowo, po wdrozeniu)
Dla aktywnych agentow bez akredytacji, wg tych samych regul (nie-critical, aktywne skille, idempotentnie):
```
docker compose -p acos-prod exec core node dist/bootstrap/accredit-backfill-cli.js --actor <login-admina|user_accounts.id> --dry-run
docker compose -p acos-prod exec core node dist/bootstrap/accredit-backfill-cli.js --actor <login-admina|user_accounts.id>
```
`--dry-run` tylko wypisuje, ile akredytacji zostanie nadanych na agenta. Gdy przelacznik `auto_accreditation` jest OFF albo `ACOS_AUTO_ACCREDIT=0`, CLI nic nie robi (najpierw wlacz przelacznik). Po backfillu: `SELECT count(*) FROM agent_accreditations WHERE status = 'active'` oraz audyt `agent.accreditation.granted` z `trigger=auto_policy`.
