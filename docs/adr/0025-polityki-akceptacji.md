# ADR-0025: Polityki akceptacji

- Status: przyjęty
- Data: 2026-12-10
- Zastępuje częściowo: ADR-0007 (reguły autonomii jako kod; oś L1-L4 jako jedyny mechanizm), ADR-0023 (zasada "każda akcja wychodząca to draft z zatwierdzeniem człowieka")
- Bez zmian: ADR-0014 (e-podpis wyłącznie człowiek)
- Spec: (dokument roboczy, poza tym repozytorium), plan: (dokument roboczy, poza tym repozytorium)

## Kontekst

Dotychczas każda akcja wychodząca agenta kończyła jako szkic i czekała na zgodę człowieka (ADR-0023), a reguły autonomii były zakodowane (ADR-0007). Silnik reguł nie miał gałęzi "wykonaj od razu". Właściciel zdecydował, że to człowiek ustawia, w których miejscach chce akceptować, a domyślnie agenci mają pełną swobodę. Zdanie "nic nie wychodzi bez zgody człowieka" przestaje być obietnicą produktu i staje się jednym z ustawień (presetem Ostrożny).

## Decyzja

1. **Polityki akceptacji jako dane w runtime.** Tabela `approval_policies` (wersjonowana, z historią) oraz czysta funkcja `resolveApprovalMode`. Zakres: instancja, kategoria, agent, agent i kategoria; próg kwotowy i warunki (nowy beneficjent, klasa odbiorcy, taint). Zmienia je wyłącznie człowiek z rolą admin, z powodem i wpisem w audycie. Agent nie ma ścieżki zapisu.
2. **Trzy tryby:** `auto`, `auto_notify`, `require_approval`. Trzy presety: Pełna swoboda, Zrównoważony, Ostrożny (dane w `approval_presets`).
3. **Kategorie akcji** jak w specu (4.2): `email_internal`, `email_external`, `payment`, `tax_filing`, `publication`, `contract_legal`, `hr_hiring`, `data_deletion`, `task_ops`, `kb_housekeeping`. Intencja bez kategorii to `uncategorized` i `require_approval` (fail closed).
4. **Wartości domyślne.** Nowe instancje startują z presetem Pełna swoboda, po ekranie onboardingu z zapisem zgody w audycie. Istniejące instancje migrują na `instance = require_approval` (migracje 0600 i 0601), czyli zachowanie bez zmian. Flaga `approval_policies` w `feature_settings` jest domyślnie OFF do końca dogfoodingu, a tryb cienia poprzedza egzekwowanie.
5. **Oś L1-L4 zostaje jako sufit możliwości agenta** (`manifest.max_autonomy`). Polityki działają w jej granicach: polityka nie podnosi agenta ponad sufit, a oś nie rozstrzyga o tym, czy człowiek akceptuje akcję mieszczącą się w możliwościach agenta.
6. **Twarda podłoga `data_deletion`:** zawsze `require_approval`, nie do wyłączenia przez żadną politykę ani preset (nieodwracalność crypto-shreddingu).
7. **`payment` i `tax_filing`:** domyślnie `require_approval` także w presecie Pełna swoboda. Tryb `auto` włącza się dopiero po osobnym, jawnym potwierdzeniu właściciela, z opisem skutków prawnych. Zgoda jest zapisywana w tabeli `approval_consents` i w audycie (`approval_policy.consent_recorded`), a dobowe limity kwotowe obowiązują.
8. **Czworo oczu dla płatności** staje się ustawieniem: domyślnie ON poza presetem Pełna swoboda, wyłączalne z potwierdzeniem.
9. **Wynik rozstrzygania** to najsurowszy z: tryb polityki, podłoga twarda, podłoga limitów, podłoga incydentu. Podłoga nigdy nie jest luzowana przez politykę.

### Twarde bezpieczniki bez zmian (nie do wyłączenia przez politykę)

Kill switch (z pierwszeństwem przed `auto`), e-podpis wyłącznie człowiek (ADR-0014, agent dostaje `FORBIDDEN`), kwarantanna niezaufanej treści (taint `untrusted`) i ochrona przed podmianą rachunku (BEC), audyt z łańcuchem skrótów (także w trybie `auto`, bez śladu `auto` nie istnieje), limity (wiadomości na minutę, głębokość przyczynowa, limity godzinowe i dobowe akcji automatycznych), etykiety AI w treści wychodzącej, zgody marketingowe i lista wykluczeń, brak samoawansu (luzowanie tylko przez człowieka, degradacja po incydencie wyłącznie w dół).

## Zmiany względem ADR-0007 i ADR-0023

- ADR-0007: zostaje funkcja czysta i brak języka polityk (Cedar, OPA nadal poza zakresem). Przestaje obowiązywać konsekwencja "zmiana reguł to zmiana kodu i testów, nie konfiguracji w runtime" w zakresie akceptacji. Test `no-auto-promotion.test.ts` zostaje zastąpiony zestawem: zapis do `approval_policies` tylko przez moduł administracyjny, degradacja tylko w dół.
- ADR-0023: zasada "każda akcja wychodząca działa wyłącznie w trybie draft i wymaga approval człowieka" zostaje zastąpiona polityką ustawianą przez człowieka. Zostają bez zmian: kolejność działów, podpis tylko człowiek (ADR-0014), czworo oczu w trybie jednoosobowym (jako ustawienie, pkt 8), zewnętrzne adaptery fake do osobnej decyzji właściciela, dane syntetyczne w środowiskach i testach.

## Konsekwencje

- `auto` ma realny efekt tylko tam, gdzie adapter jest realny i konektor jest w trybie `execute` (`connector_settings`). Zewnętrzne adaptery (bank, KSeF, poczta) pozostają fake do osobnej decyzji właściciela, więc tam wynik to nadal szkic z komunikatem, czego brakuje.
- Zmienia się ocena prawna: zautomatyzowane decyzje (RODO art. 22), nadzór ludzki (AI Act art. 14) i oznaczanie treści (art. 50) wymagają przeglądu per kategoria przed włączeniem `auto` (aktualizacja `docs/compliance`, konsultacja prawna).
- Skrzynka decyzji zawiera tylko pozycje `require_approval`; dochodzi widok "Wykonane automatem" z regułą, która akcję dopuściła, i cofnięciem tam, gdzie adapter je wspiera.
- Nowe zdarzenia audytu: `approval_policy.changed`, `policy.intent.auto_approved`, `policy.intent.auto_notified`, `approval_policy.limit_hit`, `approval_policy.degraded`, `approval_policy.preset_applied`, `approval_policy.consent_recorded`.
- Odwracalność: flaga `approval_policies` OFF albo preset Ostrożny przywraca zachowanie draft w całości (runbook `docs/runbooks/approval-policies.md`).
- Stan wdrożenia: decyzja przyjęta, implementacja według planu (etapy 1-6). Do czasu etapu 4 kod nadal działa w trybie draft; dokumentacja opisuje to rozróżnienie jawnie.
