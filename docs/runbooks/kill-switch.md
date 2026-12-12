# Runbook: kill switch

Kill switch zatrzymuje nowe intencje i zadania: globalnie, dla agenta albo dla konektora.
Endpoint: `POST /admin/kill-switch` (klienci serwisowi) i `POST /api/v1/admin/kill-switch` (UI).
Wymagana rola `admin`.

## Ciało żądania
- `action`: `engage` albo `disengage`
- `scope`: `global`, `agent`, `connector`
- `target_id`: wymagany dla `agent` i `connector`, zabroniony dla `global`
- `reason`: wymagany, krótki opis
- `approval_code`: tylko przy drugim kroku engage agenta klasy `critical`

## Nazwa agenta a UUID
Dla `scope=agent` można podać nazwę logiczną (nazwa manifestu) albo UUID.
Nazwa jest normalizowana (trim, małe litery, zwinięte spacje) i zamieniana na UUID.
W bazie `target_id` to zawsze UUID, a oryginalna nazwa trafia tylko do `reason`.
Nieznana nazwa daje `NOT_FOUND`. Ta sama nazwa u kilku agentów daje błąd "niejednoznaczna nazwa agenta":
wtedy podaj UUID.

## Klasa ryzyka agenta
Kolumna `agents.risk_class`: `low`, `medium` (domyślnie), `critical`.
Engage agenta `critical` wymaga potwierdzenia drugiego admina (cztery oczy):
1. Admin A wysyła engage bez `approval_code`. Odpowiedź 202 zawiera `approval_code` (wniosek jest jednorazowy, ważny 1 h).
2. Admin B (inny niż A) wysyła to samo żądanie z tym `approval_code`. Dopiero wtedy switch jest aktywowany.
Ten sam admin, zły albo zużyty kod daje `FORBIDDEN`. Wnioski leżą w tabeli `kill_switch_cosign` (migracja `0597`).
Ustawienie klasy: `UPDATE agents SET risk_class = 'critical' WHERE id = '<uuid>';` (w oknie serwisowym, z wpisem do audytu).

## Procedura
1. Engage: wyślij żądanie z `reason`. Audyt zapisuje `risk_class`.
2. Sprawdź: worker nie pobiera zadań wykluczonego agenta (`claimNext` porównuje znormalizowane `target_id`).
3. Release: `action=disengage` z tym samym `scope` i `target_id`. Zadania zatrzymane w trakcie
   nie są jeszcze automatycznie kierowane ponownie (planowane: Zadanie 2).

## Uwagi
- Aktywny switch dla tego samego celu nie duplikuje się, bez względu na wielkość liter.
- Migracja `0596` dodaje `agents.risk_class` i normalizuje aktywne wpisy `kill_switches`.

## Alert o zatrzymanych zadaniach (KillSwitchEngagedLong)

Zadania zatrzymane kill switchem wracaja do `queued` i nie trafiaja do DLQ, wiec same nie wygasna. `infra/ops/killswitch-metric.sh` zapisuje do textfile collectora wiek najstarszego aktywnego przelacznika (`acos_killswitch_engaged_age_seconds`); regula `KillSwitchEngagedLong` zapala sie po 4 h. Uruchamiaj z timera/crona co 10 minut w ciagu dnia (`PSQL_CMD`, `KILLSWITCH_METRICS_FILE` w srodowisku). Reakcja: zwolnij przelacznik albo zdecyduj o anulowaniu zadan.
