# Deklaracja zgodności systemu AI z AI Act i RODO

> SZKIC. Do wewnętrznego przeglądu i zatwierdzenia przez administratora oraz prawnika. Nie podpisywać bez weryfikacji prawnej.

Niniejsza deklaracja dotyczy systemu AI Company OS, będącego platformą agentów AI wspierających obieg dokumentów i korespondencję w organizacji. Deklarację składa administrator systemu w imieniu i na rzecz organizacji.

## 1. Identyfikacja systemu

- Nazwa systemu: [DO UZUPEŁNIENIA]
- Wersja: [DO UZUPEŁNIENIA]
- Pozycja w rejestrze ai_systems: [DO UZUPEŁNIENIA: identyfikator]

## 2. Klasyfikacja ryzyka wg AI Act

System jest sklasyfikowany jako system o ograniczonym ryzyku. AI Act nakłada na niego obowiązki przejrzystości określone w art. 50, w tym obowiązek informowania osób fizycznych, że mają do czynienia z systemem sztucznej inteligencji.

System nie jest zaliczany do kategorii wysokiego ryzyka: nie mieści się w żadnym z obszarów wymienionych w załączniku III do AI Act oraz nie dokonuje w pełni zautomatyzowanych decyzji wpływających na sytuację prawną osoby fizycznej lub w istotny sposób ją dotykających, o których mowa w art. 22 RODO.

## 3. Rola organizacji w świetle AI Act

W zakresie agentów opracowanych i wdrożonych we własnym zakresie organizacja pełni rolę dostawcy w rozumieniu AI Act. W zakresie zewnętrznych modeli językowych, na których oparto działanie agentów, organizacja pełni rolę podmiotu wdrażającego w rozumieniu AI Act.

## 4. Rejestr systemu

Każda instancja systemu podlega obowiązkowemu wpisowi do rejestru ai_systems. Powiązanie poszczególnych agentów z konkretną pozycją rejestru jest egzekwowane na poziomie bazy danych oraz interfejsu programowego (API). Uruchomienie agenta bez przypisanej, aktywnej pozycji rejestru jest technicznie zablokowane.

## 5. Ograniczenia w zakresie danych

Zakazane jest umieszczanie danych szczególnych kategorii, o których mowa w art. 9 RODO, w zapytaniach wejściowych kierowanych do modeli językowych.

Bramka techniczna blokuje przekazywanie danych identyfikujących osoby fizyczne do zewnętrznych dostawców modeli, z którymi nie zawarto umowy powierzenia przetwarzania danych (art. 28 RODO). Wykrywanie danych osobowych w treści zapytań odbywa się automatycznie, za pomocą wzorców wyrażeń regularnych.

## 6. Nadzór człowieka

Agenci systemu działają wyłącznie w ramach zatwierdzonych zakresów uprawnień. Operacje mające wpływ na sytuację prawną osoby fizycznej lub na formalny obieg dokumentu podlegają zatwierdzeniu przez upoważnionego pracownika, o ile polityka akceptacji ich nie dopuszcza w trybie automatycznym po ocenie prawnej. Człowiek ustawia w politykach akceptacji, w których kategoriach zatwierdza akcje, a w których agent działa automatycznie w granicach limitów, twardych podłóg i pełnego audytu. Decyzje wywołujące skutki prawne wobec osób fizycznych pozostają w trybie wymagającym zatwierdzenia przez człowieka, a przed włączeniem trybu automatycznego w takiej kategorii wymagana jest ocena art. 22 RODO. [Do uzupełnienia przez operatora: aktualny preset i lista kategorii w trybie `auto`.]

## 7. Rejestr czynności i retencja danych

Rejestr czynności przetwarzania prowadzony jest zgodnie z wymogami art. 30 RODO. Okresy przechowywania danych określają wewnętrzne polityki retencji. Po upływie terminu retencji dane podlegają usunięciu kryptograficznemu (crypto-shredding), czyli trwałemu zniszczeniu kluczy szyfrujących, co czyni odzyskanie danych niemożliwym.

## 8. Incydenty

Incydenty dotyczące systemu, w tym naruszenia bezpieczeństwa i nieautoryzowane użycie, są odnotowywane w rejestrze incydentów. W przypadku naruszenia ochrony danych osobowych wymagającego powiadomienia organu nadzoru administrator składa zgłoszenie do UODO w terminie 72 godzin od uzyskania wiedzy o zdarzeniu. Terminy ustawowe liczone są w strefie czasowej Europe/Warsaw i rejestrowane w tabeli statutory_deadlines.

## 9. Przeglądy

Deklaracja podlega przeglądowi co najmniej raz w roku. Aktualizacja jest wymagana przy każdej istotnej zmianie systemu, w tym przy zmianie modelu językowego, rozszerzeniu zakresu uprawnień agentów lub zmianie zewnętrznego dostawcy.

## 10. Podpis administratora

- Imię i nazwisko: [DO UZUPEŁNIENIA]
- Funkcja: [DO UZUPEŁNIENIA]
- Data: [DO UZUPEŁNIENIA]
- Podpis: [DO UZUPEŁNIENIA]
