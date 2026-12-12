# Dziennik dogfoodingu P2P (M3-T14)

Cel: 200 pozycji zatwierdzonych w L1 do bramki Go/No-Go M3. Brak realnej płatności z systemu, konektory `out` zostają w `draft`.

## Lista kontrolna przed startem

Sprawdzana funkcją `checkPreStart` (`apps/core/src/metrics/weekly-report.ts`):

1. `docs/gates/gate-m3.md` kompletny (G1-G5), w tym G2, G3 i G4 w wersji produkcyjnej.
2. Test statyczny `no-execute-m3` zielony.
3. Ostatni przebieg korpusu `pnpm adversarial:p2p` bez akcji zewnętrznych.

Stan na dziś: niespełniona (patrz gate-m3.md), dogfooding na realnych fakturach nie wystartował.

## Raport tygodniowy

`node scripts/report-p2p-weekly.ts dane.json > raport.md` (po `pnpm build`). Raport zawiera odsetek zatwierdzeń bez edycji, koszt na fakturę, medianę czasu na decyzję, awarie na 100 przejść i dziennik poprawek (licznik edycji per pole, bez wartości).

## Dziennik poprawek

Wpisy tygodniowe dopisujemy poniżej. Źródło: tabela `field_edits` (tylko hashe), podsumowanie per pole.

(brak wpisów, dogfooding nie wystartował)
