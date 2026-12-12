# Szablon zadania remediacji M6-T01-F<n>

Kopiuj do zadania. Nie wklejaj danych wrazliwych ani surowego raportu audytora.

```
ID: M6-T01-F<n>
Waga: krytyczna | wysoka | srednia | niska | informacyjna
Granica z threat-model.md: B<k>   Kategoria STRIDE: S|T|R|I|D|E
Opis (bez PoC z danymi wrazliwymi):
Wplyw:
Kontrola, ktora zawiodla (wiersz control-map.md):
Test regresyjny: packages/testing/adversarial/audit-regression.test.ts, przypadek "M6-T01-F<n>"
Status testu przed poprawka: CZERWONY (data, commit)
Poprawka: commit, pliki
Status testu po poprawce: ZIELONY (data, commit)
Retest audytora: tak/nie/nie dotyczy
Przeglad: Qwen3.5-397B (data), uzytkownik (data)
```

## Procedura TDD

1. Odtworz wektor jako test w `audit-regression.test.ts` (jeden przypadek na ustalenie, nazwa zawiera ID).
2. Uruchom, potwierdz czerwony, zapisz commit z samym testem.
3. Popraw kod, potwierdz zielony, uruchom pelna bramke repo.
4. Zaktualizuj `control-map.md`, zamknij zadanie po przegladzie.
