# Runbook: polityki akceptacji (powrót do trybu draft, degradacja)

Dotyczy modelu z ADR-0025. Do czasu wdrożenia etapów 4 i 5 planu ((dokument roboczy, poza tym repozytorium)) kod działa wyłącznie w trybie draft, a poniższe kroki opisują stan docelowy. Zmiany polityk wykonuje wyłącznie człowiek z rolą `admin`, z powodem w audycie.

## Powrót do trybu draft (wszystko czeka na człowieka)

Wybierz jedną z dróg, od najszybszej.

1. **Kill switch** (gdy trzeba zatrzymać także nowe zadania): [kill-switch](kill-switch.md). Stan wstrzymania zawsze wymusza `require_approval` albo odrzucenie, niezależnie od polityki.
2. **Flaga `approval_policies` OFF** w `/ustawienia`: silnik przestaje egzekwować polityki i wraca do zachowania sprzed ADR-0025 (każda akcja wychodząca to szkic do zatwierdzenia). Polityki i historia zostają w bazie.
3. **Preset Ostrożny** (`POST /admin/approval-policies/preset` albo zakładka Akceptacje): wszystkie kategorie na `require_approval`, czworo oczu dla płatności ON. Wybór presetu pokazuje różnicę względem stanu bieżącego przed zapisem i trafia do audytu (`approval_policy.preset_applied`).
4. **Przywrócenie wcześniejszej wersji** polityki z historii, gdy problem dotyczy jednej zmiany.

Po powrocie sprawdź:
- w skrzynce decyzji pojawiają się nowe szkice (a nie wpisy "Wykonane automatem"),
- w audycie nie ma nowych zdarzeń `policy.intent.auto_approved` po czasie zmiany,
- pozycje, które czekały przed zmianą, zostały w skrzynce (nie wykonują się wstecznie same).

Akcje już wykonane automatem nie są cofane przez zmianę polityki. Tam, gdzie adapter to wspiera, użyj "Cofnij" w widoku "Wykonane automatem" (`ChannelDispatcher.cancel`), w oknie `undo_window_sec`.

Instancje istniejące przed wdrożeniem startują z `instance = require_approval` (migracja 0600/0601), więc dla nich draft jest stanem domyślnym.

## Reakcja na `approval_policy.degraded`

Zdarzenie oznacza, że po incydencie system sam zaostrzył politykę: agent i kategoria wróciły do `require_approval`. Degradacja działa tylko w dół, a ponowne włączenie `auto` robi wyłącznie człowiek.

1. Znajdź zdarzenie w audycie: agent, kategoria, przyczyna (np. odrzucenie przez człowieka serii akcji, naruszenie limitu, alert BEC) i `policy_version`.
2. Sprawdź akcje wykonane automatem przed incydentem (widok "Wykonane automatem", filtr po agencie i kategorii). Oceń skutki, w razie potrzeby cofnij lub skoryguj ręcznie.
3. Zdecyduj, czy zatrzymać agenta ([kill-switch](kill-switch.md), agent klasy `critical`: druga osoba i kod ważny godzinę).
4. Zbadaj przyczynę (treść z kwarantanny, prompt injection, błędna reguła). Zapisz wniosek w dzienniku incydentów.
5. Ponowne włączenie `auto`: tylko admin, z powodem; kategorie wysokiego ryzyka (`payment`, `tax_filing`, `contract_legal`) wymagają zapisu zgody (`approval_consents`) i opcjonalnie drugiego administratora. `data_deletion` zawsze zostaje na `require_approval`.
6. Zweryfikuj łańcuch audytu po incydencie ([audit-anchor](audit-anchor.md)).

## Zdarzenie `approval_policy.limit_hit`

Limit godzinowy, dobowy lub kwotowy dla `auto` został przekroczony: wynik zmienia się na `require_approval` do końca okna. To nie awaria. Przejrzyj, czy limit jest zbyt niski, czy agent generuje lawinę akcji; limit zmienia człowiek z powodem.

## Uczciwe zastrzeżenie

Zewnętrzne adaptery (bank, KSeF, poczta) są nadal fake do osobnej decyzji właściciela. Tryb `auto` ma efekt tylko tam, gdzie adapter jest realny, a konektor w trybie `execute`; w pozostałych przypadkach wynik to szkic z komunikatem, czego brakuje.
