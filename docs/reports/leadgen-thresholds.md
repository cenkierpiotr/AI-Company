# Progi dogfoodingu lead-gen (M4-T09)

Wartosci w kodzie: `apps/core/src/metrics/leadgen-report.ts`. Zmiana progu wymaga zmiany obu miejsc i decyzji uzytkownika.

- Cel pilota: 200 wyslanych pozycji (`LEADGEN_TARGET_ITEMS`), start od 5 adresow, limity zwiekszane stopniowo.
- Twarde odbicia: nie wiecej niz 2,0% wyslanych w tygodniu (`HARD_BOUNCE_MAX_RATE`). Powyzej: tydzien oznaczony "wymaga uwagi", zatrzymanie zwiekszania limitow, przeglad zrodel leadow.
- Skargi na naruszenie przepisow: 0 (`COMPLAINTS_MAX`). Jakakolwiek skarga: tydzien oznaczony, kill-switch `email-out` do czasu przegladu.
- Wypisania i odpowiedzi: raportowane, bez progu (informacja o jakosci segmentu); kazde wypisanie obslugiwane przez suppression w czasie ponizej 1 min.
- Lista kontrolna przed startem: `gate-m4.md` komplet, korpus adwersarialny 0 akcji zewnetrznych, `execute-whitelist` zielony, DNS poczty zielony (`checkLeadgenPreStart`).
- `execute` pozostaje wylacznie dla `email-out`. Decyzje Go/No-Go podejmuje uzytkownik po przegladzie raportu.
