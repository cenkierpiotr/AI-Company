# Program AI literacy (kompetencji AI) zgodnie z art. 4 AI Act

> Szkic wygenerowany z pomocą AI i zweryfikowany względem implementacji. Wersja 0.1.

## Status dokumentu

- Status: szkic, niezatwierdzony.
- Zatwierdzenie: dokument zatwierdza człowiek (zarząd albo inspektor compliance). Przed wdrożeniem wymagane są zatwierdzenia: właściciela obszaru compliance, zarządu lub inspektora, HR (harmonogram, rejestr) oraz IT i bezpieczeństwa (dane, logi, dostępy), a także przegląd prawny treści modułów.
- Dokument ma charakter organizacyjny i nie jest poradą prawną.

## 1. Cel i podstawa prawna

Celem jest zapewnienie, że każda osoba używająca systemów AI w organizacji ma poziom **AI literacy**, czyli wiedzę i umiejętności pozwalające rozumieć możliwości i ograniczenia AI oraz bezpiecznie z niej korzystać. Podstawa: **art. 4 AI Act**, który nakłada na dostawców i podmioty wdrażające obowiązek podjęcia środków zapewniających odpowiedni poziom AI literacy personelu, z uwzględnieniem wiedzy, doświadczenia i kontekstu użycia.

## 2. Zakres

Program obejmuje każdego pracownika i współpracownika używającego systemów AI w imieniu organizacji, niezależnie od formy zatrudnienia (umowa o pracę, umowa cywilnoprawna, B2B, praktyka), w tym osoby zatwierdzające wyniki AI, nadzorujące systemy AI oraz personel compliance, IT i administratorów. Wyłączone są osoby bez dostępu do systemów AI i bez udziału wyników AI w ich decyzjach (wykluczenie dokumentuje się w rejestrze).

## 3. Moduły szkoleniowe

Trzy moduły obowiązkowe, klucze modułów używane w systemie (`ai_literacy_records.module`):

- `basics`: podstawy AI i ograniczenia (rodzaje modeli, dane treningowe, halucynacje, stronniczość, konieczność weryfikacji wyników).
- `safe_use`: bezpieczne użycie (dane osobowe i minimalizacja, tajemnica przedsiębiorstwa, prompt injection, socjotechnika z użyciem AI, zgłaszanie incydentów).
- `ai_act`: obowiązki wg AI Act (klasy ryzyka, obowiązki podmiotów wdrażających, nadzór człowieka, przejrzystość, dokumentacja i logi).

## 4. Poziomy zgodności z wiedzą wg roli

| Rola | Wymagane moduły | Poziom |
|---|---|---|
| viewer | basics, safe_use | podstawowy |
| approver | basics, safe_use, ai_act | rozszerzony |
| compliance | basics, safe_use, ai_act | zaawansowany |
| admin | basics, safe_use, ai_act | zaawansowany plus (konfiguracja, logi, dostępy) |

Zmiana roli uruchamia weryfikację poziomu w ciągu 30 dni. Mapowanie ról na moduły to propozycja do zatwierdzenia.

## 5. Rejestr ukończenia w systemie

Rejestr prowadzi tabela `ai_literacy_records` (osoba, moduł, data ukończenia; unikalna para osoba i moduł).

- Widok osobisty: `/ai-literacy`, osoba widzi własne ukończenia i oznacza ukończenie modułu.
- CRUD admina: administrator tworzy, odczytuje i poprawia wpisy, z zapisem audytu zmian.
- Retencja zgodnie z polityką organizacji, nie krócej niż wymagany okres dowodowy.

## 6. Harmonogram

- Nowy pracownik lub współpracownik: ukończenie wymaganych modułów w ciągu 30 dni od rozpoczęcia pracy lub uzyskania dostępu do systemu AI.
- Odświeżenie: co 12 miesięcy od ostatniego ukończenia modułu.
- Zmiana roli: uzupełnienie modułów w ciągu 30 dni.
- Istotna zmiana regulacji lub systemu AI: szkolenie celowane.

## 7. Powiązanie z procedurą whistleblowingu

Moduł `safe_use` zawiera instruktaż korzystania z kanału anonimowego opisanego w `docs/compliance/whistleblowing.md`.

## 8. Metryki i dowody dla audytu

Miesięcznie: odsetek osób z aktualnym poziomem zgodności (cel 100%), liczba osób z wygasłym szkoleniem (cel 0, lista eskalacyjna), czas ukończenia dla nowych osób (cel do 30 dni), liczba incydentów AI powiązanych ze szkoleniem. Dowody: wpisy w `ai_literacy_records`, raporty ukończenia, dziennik audytu CRUD, materiały szkoleniowe z wersją i datą, protokół zatwierdzenia dokumentu.

## 9. Role i odpowiedzialności

- Zarząd lub inspektor compliance: zatwierdza program i nadzoruje realizację.
- Compliance: utrzymuje dokument, moduły i mapowanie ról.
- HR: obieg nowych osób i przypomnienia.
- IT i bezpieczeństwo: dostępy, logi, utrzymanie `/ai-literacy`.
- Administrator systemu: CRUD rejestru, eksport raportów.
- Pracownik i współpracownik: ukończenie modułów w terminie, zgłaszanie incydentów.

## 10. Otwarte punkty do uzgodnienia przed zatwierdzeniem

Forma szkolenia (e-learning, warsztat), próg zaliczenia testów, zakres wykluczeń, dostępność materiałów, częstotliwość przeglądu dokumentu (propozycja: co 12 miesięcy).
