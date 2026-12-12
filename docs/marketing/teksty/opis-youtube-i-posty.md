# Opis YouTube, posty LinkedIn i opis repozytorium

Status: teksty do akceptacji. Adres strony jako placeholder: [ADRES STRONY]. Film nie jest produkowany.

## YouTube

**Tytuł:** AI Company OS: AI przygotowuje szkice, człowiek podpisuje

**Opis:**

Mała firma nie potrzebuje kolejnego chatbota. Potrzebuje spokojnego systemu, w którym AI przygotowuje szkice, a człowiek decyduje i podpisuje. W tym filmie pokazuję AI Company OS oczami właściciela małej firmy w nowym, ciemnym interfejsie: pulpit, Biuro z mapą działów i biurkami agentów AI, Skrzynkę decyzji w trzech strefach (Krytyczne, Wymaga uwagi, Rutynowe), kreator zatrudnienia agenta AI w 4 krokach oraz kill switch z powodem. Zobaczysz, gdzie AI pomaga, a gdzie nadal musi być człowiek. Nie obiecuję autonomii. Pokazuję, jak oddzielić szkic od decyzji i jak zostawić ślad audytowy.

0:00 Intro
0:05 Problem
1:05 Rozwiązanie
3:00 Dzień z systemem
5:50 Bezpieczeństwo i kontrola człowieka
7:55 Wyniki testów
8:30 Co działa i co jest wyłączone
9:10 Uczciwy status
9:40 Zobacz demo

System działa w trybie draft, a każdy szkic wymaga zatwierdzenia przez człowieka. Demo jest na danych syntetycznych (fikcyjna firma) i nie zostało zweryfikowane na prawdziwej firmie. Twarze w filmie są syntetyczne i oznaczone etykietą AI. Strona projektu: [ADRES STRONY]

**Tagi:** AI Company OS, sztuczna inteligencja, automatyzacja firmy, szkice AI, zatwierdzanie przez człowieka, kontrola człowieka, kill switch, audyt AI, bezpieczeństwo AI, dane syntetyczne, uczciwy status, wdrożenie AI, procesy biznesowe, governance AI, KSeF, mała firma

## Posty LinkedIn

### Post 1: AI przygotowuje, człowiek podpisuje

W AI Company OS nic nie wychodzi bez mojej decyzji.

AI przygotowuje mail, płatność i podpis. Każdy z nich jest szkicem. Tryb draft. Nic nie idzie dalej samo.

Wszystko ląduje w skrzynce decyzji. Mam trzy przyciski: tak, nie, popraw.

Jeśli agent spróbuje podpisać dokument, dostaje odmowę. Ta próba trafia do audytu. Widzę, co i kiedy się stało.

To proste. AI robi przygotowanie. Człowiek podpisuje. Odpowiedzialność zostaje po mojej stronie.

Nie chcę autonomicznego podpisu. Chcę szybkość AI i kontrolę człowieka.

Link: [ADRES STRONY]

#AI #Automatyzacja #Compliance

### Post 2: kill switch i księga audytu

W fabryce czerwony przycisk nie stoi dla ozdoby. W systemie agentów też nie powinien.

W AI Company OS jest kill switch. Działa na trzech poziomach: globalnie, dla jednego agenta albo dla jednego konektora. Zatrzymuje nowe zadania.

Użyć go może tylko administrator. Musi podać powód.

Audyt to księga bez wyrywanych kartek. Wpisy są połączone łańcuchem skrótów. Zmiana jednego psuje łańcuch. Kotwice trzymam poza bazą, więc sama podmiana bazy nie wystarczy.

Przy agencie klasy critical jeden administrator to za mało. Zatrzymanie wymaga drugiego.

Dzięki temu mogę pokazać audytorowi każdy krok agenta.

Link: [ADRES STRONY]

#AIAgents #Audyt #Bezpieczeństwo

### Post 3: uczciwy status

Wolę powiedzieć wprost, co działa, a co nie.

112 przypadków prompt injection przeszło lokalnie. Ale to provider deterministyczny, nie żywy model. Na prawdziwym modelu tego nie sprawdzałem.

Czternastodniowy test na prawdziwej firmie jeszcze nie ruszył. Mam przebieg na danych syntetycznych, to nie jest dowód.

Wartość biznesowa niezweryfikowana. KSeF sprawdzony na nagraniach syntetycznych, nie na realnych fakturach.

Wolę to napisać teraz, niż tłumaczyć się później.

Co z tego mam? Działający szkielet, nie gotowy produkt.

Kto chce przetestować i powiedzieć mi, gdzie pęka?

Link: [ADRES STRONY]

#AI #KSeF #buildinpublic

### Post 4: biuro, które widać

W AI Company OS widzę swoje biuro.

Na mapie Biura są działy i biurka agentów AI. Klikam biurko i otwiera się panel agenta: rola, zakres pracy, ostatnie działania.

AI CEO Ania kieruje działami i porządkuje zadania.

W systemie jest 1000 portretów agentów. Każdy ma wyraźny znaczek AI. Dzięki temu nikt nie pomyli agenta z człowiekiem.

Interfejs jest ciemny, działa też na telefonie i spełnia WCAG 2.1/2.2 AA. Demo jest na danych syntetycznych.

Link: [ADRES STRONY]

#AI #UX #Automatyzacja

### Post 5: skrzynka decyzji z hamulcem

Skrzynka decyzji w AI Company OS ma hamulec.

Sprawy są w trzech strefach: Krytyczne, Wymaga uwagi, Rutynowe. Przy krytycznych celowo dodaję tarcie: trzeba otworzyć dwie sekcje i odczekać trzy sekundy. Dopiero wtedy zatwierdzenie staje się aktywne.

Po decyzji mam pięć sekund na cofnięcie. Rutynę zatwierdzam paczkami, a skróty Alt+J/K/A/E/R przyspieszają codzienną pracę.

To nadal szkice. Ostatnie słowo ma człowiek.

Link: [ADRES STRONY]

#AIAgents #Compliance #UX

## Opis repozytorium GitHub

**PL:** ACOS to system operacyjny firmy prowadzonej przez role i persony AI. Człowiek zatwierdza i podpisuje, akcje wychodzące to drafty. Kill switch, audyt z łańcuchem skrótów, moduły i integracje domyślnie wyłączone, API i MCP. Faza implementacji, syntetyczne dane demo.

**EN:** ACOS is an operating system for a company run by AI roles and personas. A human approves and signs; outgoing actions are drafts. Kill switch, hash-chain audit, modules and integrations off by default, API and MCP. Implementation phase, synthetic demo data.
