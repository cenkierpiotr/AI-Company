# AI Company OS dla osób nietechnicznych

[PL dla nietechnicznych](PL-dla-nietechnicznych.md) | [PL technicznie](PL-technicznie.md) | [EN for non-technical](EN-for-non-technical.md) | [EN technical](EN-technical.md) | [README](../../README.md)

## Spis treści

1. [Co to jest](#1-co-to-jest)
2. [Jaki problem rozwiązuje](#2-jaki-problem-rozwiązuje)
3. [Jak wygląda dzień z systemem](#3-jak-wygląda-dzień-z-systemem)
4. [Bezpieczeństwo i kontrola człowieka](#4-bezpieczeństwo-i-kontrola-człowieka)
5. [Co jest gotowe, a co domyślnie wyłączone](#5-co-jest-gotowe-a-co-domyślnie-wyłączone)
6. [Prawdziwy status i ograniczenia](#6-prawdziwy-status-i-ograniczenia)
7. [Obrazowe metafory](#7-obrazowe-metafory)
8. [Słowniczek pojęć](#8-słowniczek-pojęć)
9. [Gdzie szukać więcej](#9-gdzie-szukać-więcej)

## 1. Co to jest

ACOS, czyli AI Company OS, to system operacyjny firmy prowadzonej przez skalowalne role i persony AI. Inspiruje się koncepcją „53 AI Agents Running a Zero Human Company", ale stawia człowieka w roli osoby, która zatwierdza i podpisuje. Asystenci AI przygotowują pracę, a szef podpisuje.

System ma lekki start i rozwija się przez „zatrudnianie" kolejnych ról oraz agentów. Robi to AI HR, korzystając z biblioteki 418 person. Każde zatrudnienie wymaga zatwierdzenia człowieka.

Pulpit dopasowuje się do jasnego lub ciemnego motywu systemu. Na górze jest pasek KPI z czterema polami (w interfejsie: Przychód, Pracownicy, Agenci AI oraz Czeka na Twoją zgodę, w koncepcji Revenue, Human Employees, AI Agents i Waiting on Your Yes). W centrum jest The Brain, czyli AI CEO. Niżej widać cztery działy: CMO, CRO, COO i CFO oraz poranny raport (morning-page). Z pierwotnej koncepcji Knowledge Layer działa na razie w tle (wyszukiwanie wiedzy), a serwery sygnałów i osobna sekcja What Interrupts the Loop nie mają jeszcze własnych widoków.

## 2. Jaki problem rozwiązuje

AI potrafi szybko pisać, planować i działać. Pojawia się pytanie: kto o tym decyduje? Bez porządku praca AI rozprasza się po wielu narzędziach i nie wiadomo, co było tylko propozycją, co zostało zatwierdzone, a co poszło na zewnątrz.

ACOS oddziela przygotowanie od zgody. Role i agenci AI przygotowują pracę, a człowiek zatwierdza. To człowiek ustawia, w których miejscach chce akceptować: osobno dla maili, płatności, deklaracji urzędowych, publikacji i innych rodzajów akcji. Domyślnie nowe instalacje dają agentom swobodę, a istniejące instalacje zostają przy pełnej akceptacji. Wszystko, co agent zrobi sam, jest w pełni zapisane w audycie. Niektóre bezpieczniki zostają zawsze: podpis składa wyłącznie człowiek, usuwanie danych zawsze wymaga zgody, a płatności i deklaracje urzędowe wymagają osobnego, jawnego potwierdzenia właściciela, zanim zaczną iść automatem. Stan wdrożenia: decyzja jest przyjęta (ADR-0025), a kod nadal działa w trybie draft do czasu wdrożenia kolejnych etapów planu.

System daje też jedno miejsce do patrzenia: Skrzynka decyzji zbiera sprawy czekające na człowieka, pasek KPI pokazuje liczbę pozycji Waiting on Your Yes, a działy nadają pracy dom. Efekt to nie firma bez ludzi, tylko firma, w której AI niesie wolumen, a człowiek niesie osąd.

## 3. Jak wygląda dzień z systemem

Zrzuty ekranu są opisane w indeksie [INDEX.md](../marketing/screens/INDEX.md); pliki PNG są lokalne (poza gitem), a dane są syntetyczne i pochodzą z fikcyjnej firmy.

### Poranny raport

Dzień zaczyna się od porannego raportu (morning-page). Pokazuje, co się zmieniło, co się rusza i co wymaga człowieka. Widać w nim pasek KPI, The Brain oraz pracę czterech działów, a pozycje wymagające uwagi trafiają do skrzynki decyzji. To nie lawina powiadomień, tylko przegląd sytuacji jak briefing przed dniem pracy.

### Skrzynka decyzji „Waiting on Your Yes"

Skrzynka decyzji to kolejka człowieka. Zbiera wszystko, co czeka na zatwierdzenie: „tak", „nie" albo „popraw". Pozycje wysokiego ryzyka lub powyżej progu kwoty wymagają drugiego czynnika (WebAuthn). To jak dwa klucze do sejfu: pierwszy to decyzja, drugi potwierdza, że decyduje właściwa osoba. Podpis zawsze wykonuje człowiek.

### AI HR zatrudnia role i agentów

AI HR odpowiada za rozrost firmy. Proponuje nowe role i agentów, dobierając persony z biblioteki 418 person. Firma może zacząć od małego zespołu i dokładać zdolności, gdy praca tego wymaga. AI HR przygotowuje propozycję, a człowiek ją zatwierdza.

**Mały zespół biurowy.** Kreator „Kogo Ci brakuje?” zadaje cztery proste pytania i podpowiada, których pracowników AI warto zatrudnić (asystent biura, sekretarz dokumentów, fakturzysta, recepcja). Po kliknięciu „Zastosuj” system ustawia zasady akceptacji i przygotowuje szkice zatrudnienia. Nic nie włącza się samo, a płatności, usuwanie danych, umowy i podatki zawsze czekają na Twoją zgodę.

**Własny pracownik.** Gdy potrzebnej roli nie ma w katalogu, opisujesz ją własnymi słowami (rola, stanowisko, obowiązki). Agent HR przygotowuje szkic z minimalnymi uprawnieniami. Po Twoim zatwierdzeniu szkic trafia do Skrzynki jako wniosek o zatrudnienie, a pracownik powstaje dopiero po Twojej decyzji tam.

### Działy CMO, CRO, COO, CFO

Na pulpicie widać cztery działy. Każdy jest domem dla ról i agentów, którzy przygotowują pracę w swoim obszarze. Działy korzystają z warstwy wiedzy (Knowledge Layer), a The Brain spina całość i kieruje sprawy do Skrzynki decyzji. Człowiek nie musi znać każdego szczegółu, ale widzi, co działy przygotowały i co czeka na jego „tak".

## Interfejs użytkownika (UI v2)

System ma nowy, ciemny interfejs, który wygląda jak biuro firmy.

- **Menu:** Pulpit, Biuro, Skrzynka, Zespół AI, Raport, Ustawienia oraz Wszystkie moduły (ponad 60 ekranów).
- **Biuro:** mapa biura z działami i biurkami agentów. Kliknięcie biurka otwiera panel agenta, a AI CEO Ania kieruje działami.
- **Agenci AI:** 1000 portretów, każdy z wyraźnym znaczkiem AI, żeby nie pomylić agenta z człowiekiem.
- **Skrzynka decyzji:** trzy strefy (Krytyczne, Wymaga uwagi, Rutynowe), podgląd skutku i dane źródłowe. Dla spraw krytycznych jest celowe tarcie: trzeba otworzyć 2 sekcje i odczekać 3 sekundy. Można cofnąć decyzję w 5 sekund, użyć skrótów Alt+J/K/A/E/R i zatwierdzać rutynę paczkami.
- **Zatrudnij agenta AI:** 4 kroki (Rola, Persona, Uprawnienia, Podsumowanie). Ostatnie słowo ma człowiek.
- **Poziomy firmy i XP:** lekka grywalizacja. **Kill switch** wymaga podania powodu i potwierdzenia.
- **Telefon i dostępność:** wersja mobilna z dolną nawigacją, zgodność z WCAG 2.1/2.2 AA.
- **Dane demo:** wszystkie ekrany demo pokazują dane syntetyczne (fikcyjna firma Medium Company).

AI przygotowuje pracę, a człowiek ustawia, gdzie ją akceptuje. Obecny kod działa w trybie draft (wszystko czeka na zatwierdzenie), a polityki akceptacji są przyjęte decyzją (ADR-0025) i czekają na wdrożenie. System nie został zweryfikowany na prawdziwej firmie.

## 4. Bezpieczeństwo i kontrola człowieka

**Polityki akceptacji.** Człowiek (administrator) ustawia w zakładce Akceptacje, które rodzaje akcji idą automatem (`auto`), automatem z powiadomieniem (`auto_notify`) albo czekają na zgodę (`require_approval`). Są trzy presety: Pełna swoboda, Zrównoważony i Ostrożny. Nowe instalacje startują z Pełną swobodą, istniejące zostają przy pełnej akceptacji. Każda zmiana polityki i każda akcja automatyczna trafia do audytu z łańcuchem skrótów. Twarde bezpieczniki zostają zawsze: kill switch, podpis wyłącznie człowiek (agent, który spróbuje podpisać, dostaje odmowę, a próba trafia do audytu), kwarantanna treści niezaufanych, etykiety AI, limity, zgody i lista wykluczeń oraz zawsze wymagana zgoda na usuwanie danych. Płatności i deklaracje urzędowe nawet w Pełnej swobodzie wymagają zgody, dopóki właściciel osobno i jawnie nie potwierdzi trybu automatycznego. Uczciwie: zewnętrzne adaptery (bank, KSeF, poczta) są nadal atrapami do osobnej decyzji właściciela, więc tryb automatyczny ma efekt tylko tam, gdzie adapter jest prawdziwy. Do czasu wdrożenia polityk kod działa w trybie draft.

**Cztery oczy.** Przy najważniejszych decyzjach jedna osoba nie wystarcza. Pozycje wysokiego ryzyka wymagają drugiego czynnika. Zatrzymanie agenta klasy critical wymaga drugiego administratora i jednorazowego kodu ważnego godzinę.

**Kill switch.** To czerwony przycisk awaryjny. Tylko administrator może go użyć i musi podać powód. Zatrzymuje nowe zadania globalnie, dla jednego agenta albo dla jednego konektora. Jeśli przełącznik pozostaje aktywny ponad 4 godziny, system podnosi alert.

**Audyt.** Wpisy w dzienniku audytu są połączone łańcuchem skrótów (hash), a konto aplikacji nie ma uprawnień do ich zmiany ani usuwania; głowa łańcucha jest dodatkowo kotwiczona poza bazą danych. To księga, z której trudno wyrwać kartkę niezauważenie.

**Prywatność.** Dane osoby można nieodwracalnie „zniszczyć", kasując jej klucz szyfrujący (crypto-shredding). Role ludzi są proste: viewer patrzy, approver zatwierdza, admin zarządza (jest też rola compliance).

## 5. Co jest gotowe, a co domyślnie wyłączone

Wszystkie opcjonalne integracje i moduły startują wyłączone. System sam nie włącza niczego, co wysyła dane na zewnątrz albo działa bez człowieka.

**Przełączniki w panelu.** Opcjonalne integracje (alerty e-mail, auto-akredytacja agentów, kopia poza serwerem) włącza administrator w panelu Ustawienia (`/ustawienia`). Domyślnie są OFF, a każda zmiana trafia do audytu. Akredytacja to formalne nadanie agentowi uprawnień do konkretnych umiejętności; domyślnie jest ręczna, a agent klasy critical nigdy nie dostaje jej automatycznie.

**Wyłączone lub w trybie draft:** eksport paczek KSeF (KSeF to państwowy system faktur w Polsce), import z ERP, telefonia SIP/SMS (tryb draft) oraz silnik procesów (tylko draft).

**Moduły działowe** (domyślnie wyłączone, tryb draft do czasu wdrożenia polityk akceptacji, potem akcje wychodzące zgodnie z ustawieniami człowieka): agile, urzędy, BHP/ESG, BI, zarząd, budżetowanie, zarządzanie zmianą, windykacja, kontrole, CRM, obiekty, grupa, HR, ubezpieczenia, audyt wewnętrzny, relacje inwestorskie, ISMS, ITSM, zarządzanie wiedzą, lean/six sigma, księga główna, prawo, logistyka, utrzymanie ruchu, marketing, płace, PMO, polityki, portale, PR, zakupy, produkcja, profile, projekty, QMS, B+R, ryzyko, fakturowanie sprzedaży, rozliczenia usług, strategia i wsparcie. Są też pakiety branżowe: handel, budownictwo, edukacja, finanse, ochrona zdrowia, produkcja, NGO i usługi IT.

**Gotowe w kodzie:** rdzeń systemu, panel webowy po polsku, AI HR, kill switch z czterema oczami, audyt z łańcuchem skrótów, szyfrowane kopie zapasowe (codziennie w dzień, opcjonalna kopia poza serwerem, test odtwarzania co tydzień przy skonfigurowanym kluczu), monitoring z alertami oraz instalator.

## 6. Prawdziwy status i ograniczenia

Projekt jest w fazie implementacji w falach. Część elementów jest gotowa, a część przygotowana, ale niesprawdzona na żywych danych.

- Dogfooding na realnych danych (14 dni własnego używania) nie wystartował. Istnieje tylko przebieg na danych syntetycznych, który nie jest dowodem.
- Wartość biznesowa nie jest zweryfikowana.
- Integracja z KSeF jest sprawdzona na nagraniach syntetycznych, bez weryfikacji na żywo.
- Zgodnie z runbookiem uruchomienia agentów produkcja miała w chwili spisania jeden agent bez akredytacji. Dane prawne (akredytacja, umowy powierzenia z dostawcami modeli językowych) musi uzupełnić właściciel.
- Zewnętrzny audyt bezpieczeństwa: przygotowano zakres i pakiet dla audytora, wyniku audytu jeszcze nie ma.
- Skrypty operacyjne domyślnie nie startują w godzinach 19:00-06:55 (cisza nocna).

System nie zastępuje decyzji człowieka.

## 7. Obrazowe metafory

- **Biuro z asystentami:** asystenci przygotowują dokumenty, szef je podpisuje.
- **Czerwony przycisk awaryjny w fabryce:** kill switch zatrzymuje linię, a cztery oczy pilnują, by nikt nie użył go pochopnie.
- **Dwa klucze do sejfu:** przy ważnej decyzji jedna osoba nie wystarcza.
- **Księga bez wyrywanych kartek:** audyt zapisuje, kto, co i kiedy zrobił.
- **Wyłączniki w bezpiecznej pozycji:** opcjonalne funkcje startują wyłączone, dopóki ktoś świadomie ich nie włączy.
- **Prawo jazdy dla agenta:** akredytacja mówi, jakich umiejętności agent może używać.

## 8. Słowniczek pojęć

- **draft:** szkic, wersja robocza; czeka na zgodę człowieka (tryb `require_approval`).
- **polityka akceptacji:** ustawienie, w którym człowiek określa, które akcje idą automatem, a które czekają na zgodę.
- **approval:** zatwierdzenie; człowiek świadomie akceptuje krok.
- **agent:** program wykonujący zadania w nadanych mu granicach.
- **persona:** rola lub profil opisujący sposób pracy i zakres odpowiedzialności.
- **akredytacja:** formalne nadanie agentowi uprawnień do konkretnych umiejętności.
- **kill switch:** awaryjne zatrzymanie nowych zadań.
- **cztery oczy:** zasada, że ważną rzecz zatwierdzają dwie osoby.
- **audyt:** zapis zdarzeń i zmian, który pozwala odtworzyć, co się stało.
- **flaga / przełącznik:** ustawienie włączone lub wyłączone.
- **KSeF:** państwowy system faktur w Polsce.
- **ERP:** system do zarządzania firmą, np. finansami i magazynem.
- **backup:** kopia zapasowa danych.
- **DR (disaster recovery):** plan powrotu do pracy po poważnej awarii.
- **crypto-shredding:** zniszczenie klucza szyfrowania, po którym dane stają się nieczytelne.
- **WebAuthn:** standard logowania kluczem lub urządzeniem, trudniejszy do podrobienia niż samo hasło.

## 9. Gdzie szukać więcej

- Strona główna projektu: [README](../../README.md)
- Opis dla inżynierów: [PL technicznie](PL-technicznie.md)
- English version: [EN for non-technical](EN-for-non-technical.md)
