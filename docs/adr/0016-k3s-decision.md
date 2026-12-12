# ADR-0016: Decyzja o k3s (M6-T08)

- Status: przyjety (M6-T08), do przegladu po pierwszych pomiarach
- Data: 2026-12-01

## Kontekst

Wdrozenie to single-tenant na Docker Compose (4 kontenery), jedna instancja na firme, maly zespol operacyjny. Review (review-fable) zaleca decyzje opartą na pomiarach, nie na modzie.

## Decyzja

NIE migrujemy do k3s w M6. Zostajemy przy Compose, a powielanie instancji realizuje skrypt instalacyjny na Compose. Pomiary zbiera `infra/ops/measure.sh` do `docs/runbooks/capacity.md`.

Ponowna ocena k3s dopiero po spelnieniu ktoregokolwiek progu:
1. wiecej niz 5 aktywnych instancji na jednym hoscie,
2. czas aktualizacji jednej instancji z przestojem powyzej 10 min mimo skryptu,
3. zuzycie RAM hosta powyzej 70% w godzinach pracy przez 7 dni,
4. wymog klienta o HA lub rolling update w umowie.

## Dane wyjsciowe

Izolacja instancji: projekt Compose `acos-<nazwa>`, osobny port i katalog sekretow. Pakiet: `infra/install/` (install.sh, update.sh z rollbackiem, testy e2e bez Dockera). Pomiary czasu instalacji i RAM na min. 2 realnych instancjach trafia do `docs/runbooks/capacity.md` (measure.sh); ponowna ocena wg progow wyzej.

## Konsekwencje

Mniej warstw awarii i aktualizacji; brak autoskalowania i HA (akceptowane przy obecnym profilu).
