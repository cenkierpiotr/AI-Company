> STATUS: wygenerowano z pomocą AI (codiX, Deepseek), WYMAGA PRZEGLĄDU PRAWNIKA.

# Retencja ustawowa

Minimalne okresy przechowywania danych i dokumentów oraz sposób ich egzekwowania w kodzie. Źródłem prawdy dla liczb jest `apps/core/src/compliance/retention-minimums.ts`; ten dokument jest warstwą opisową. Źródło: audyt (dokument roboczy, poza tym repozytorium), luka P0 nr 1.

## Tabela minimalnych okresów

| Kategoria | Minimum | Podstawa prawna | Od kiedy liczony |
|---|---|---|---|
| Księgi rachunkowe i dokumenty księgowe | 5 lat | ustawa o rachunkowości art. 74; ordynacja podatkowa art. 70 | koniec roku obrotowego, którego dotyczą |
| Faktury | 5 lat | jak wyżej; ustawa o VAT (do weryfikacji artykuł) | koniec roku podatkowego |
| Akta płacowe i pracownicze | 10 lat | Kodeks pracy art. 94 pkt 9b i art. 51b; ustawa o SUS art. 125a | koniec roku kalendarzowego zakończenia stosunku pracy |
| Dokumentacja powypadkowa | 10 lat | przepisy o wypadkach przy pracy (do weryfikacji artykuł) | od sporządzenia dokumentacji |
| Zgłoszenia sygnalistów | 3 lata po zakończeniu postępowania | ustawa o ochronie sygnalistów (do weryfikacji artykuł i sposób liczenia) | zakończenie działań następczych |
| Polisy i szkody | do przedawnienia roszczeń | Kodeks cywilny art. 118 i nast. | wymagalność roszczenia |
| Rekrutacja | 180 dni | zgoda kandydata lub art. 22(1) KP (do weryfikacji) | zakończenie rekrutacji |
| Dziennik audytu | min. 6 miesięcy | AI Act art. 12 i 19 (do weryfikacji) | wytworzenie wpisu |

Rekrutacja (180 dni) jest celowo krótsza niż dokumentacja księgowa i pracownicza: nie jest ona taką dokumentacją, a okres wynika ze zgody lub minimalizacji.

## Zasada: obowiązek archiwizacji przeważa nad żądaniem usunięcia

Art. 17 ust. 3 lit. b RODO wyłącza prawo do usunięcia, gdy przetwarzanie jest niezbędne do wypełnienia obowiązku prawnego. Żądanie usunięcia nie może zniszczyć dokumentu objętego retencją ustawową. Odmowę należy zarejestrować (identyfikator wniosku, kategoria, podstawa prawna, data upływu retencji, osoba zatwierdzająca).

Stan wdrożenia: ledger przechowuje wyłącznie nieprzejrzyste `partnerRef` bez danych osobowych, co ogranicza kolizję. Techniczny rejestr odmów i blokada usunięcia na czas obowiązku archiwizacji NIE są jeszcze wdrożone (pozycja "do wdrożenia" w DPIA, R9).

## Jak system liczy okres

Pełne lata są przeliczane na dni z rocznym zapasem 365 dni, bo terminy ustawowe biegną od końca roku kalendarzowego, a system liczy od zdarzenia:

- 5 lat: 5 x 365 + 365 = 2190 dni (`ACCOUNTING_MIN_RETENTION_DAYS`)
- 10 lat: 10 x 365 + 365 = 4015 dni (`PAYROLL_MIN_RETENTION_DAYS`, `ACCIDENT_MIN_RETENTION_DAYS`)

## Konfiguracja

- `PAYROLL_RETENTION_DAYS`: zakres 4015-18250 (50 lat dla osób zatrudnionych przed 2019 bez raportu ZUS RIA). Wartość spoza zakresu lub niecałkowita daje minimum (4015); konfiguracja nie może skrócić okresu poniżej ustawowego. Domyślna: 4015.
- Dokumentacja powypadkowa (BHP): stała 4015 dni.
- `HR_RETENTION_DAYS` (rekrutacja): bez zmian, domyślnie 180, zakres 1-730, bo dotyczy kandydatów.

## Testy

`apps/core/test/compliance/retention-minimums.test.ts` pilnuje: minimów (ksiegi >= 5 lat, place i BHP >= 10 lat), że env nie skróci retencji płac, funkcji `clampRetentionDays` oraz rejestru klas z podstawą prawną. Rejestr czynności (`ropa.md`) przywołuje te same stałe w `processing-registry.ts`.

## Otwarte punkty dla prawnika

1. Potwierdzić artykuły dla dokumentacji powypadkowej i sygnalistów oraz moment początkowy liczenia.
2. Czy zapas 365 dni jest dopuszczalny we wszystkich kategoriach (zasada minimalizacji).
3. Dokumentacja księgowa w module dokumentów (`retention_class`): mapowanie klas na minima (obecnie dowolny ciąg do 40 znaków, bez walidacji minimum).
4. Art. 22(1) KP jako podstawa 180 dni dla kandydatów.
5. Wartość domyślna dla polis i szkód (termin zmienny).
