# Pitch: prezentacja produktowa AI Company OS

Odbiorca: właściciel małej firmy. Status: tekst do akceptacji. Demo na danych syntetycznych, system w trybie draft, niezweryfikowany na prawdziwej firmie.

## Slajd 1: AI Company OS: biuro AI pod kontrolą właściciela

**Treść:**
* ACOS to system operacyjny firmy z asystentami AI.
* Asystenci pracują w rolach i przygotowują pracę do decyzji.
* Właściciel zatwierdza i podpisuje, AI niesie wolumen.

**Notatki mówcy:**
Pokażę ACOS z perspektywy właściciela małej firmy. To nie jest firma bez ludzi, tylko biuro, w którym asystenci AI przejmują wolumen pracy. Decyzje i podpis zostają po stronie człowieka. Przejdziemy przez problem, rozwiązanie, pulpit, AI HR i dzień z systemem.

## Slajd 2: Problem: kto decyduje?

**Treść:**
* AI szybko pisze i działa.
* Praca rozprasza się po wielu narzędziach.
* Nie wiadomo, co było propozycją, co zatwierdzone, a co wyszło na zewnątrz.

**Notatki mówcy:**
Problemem nie jest brak narzędzi AI, tylko brak porządku wokół decyzji. Bez niego tempo zamienia się w bałagan. AI może przejąć wolumen, ale nie zastąpi osądu. Potrzebne jest jedno miejsce, które oddziela przygotowanie od zgody.

## Slajd 3: Rozwiązanie: biuro z asystentami

**Treść:**
* Asystenci AI przygotowują dokumenty, oferty i odpowiedzi.
* Człowiek zatwierdza, poprawia albo odrzuca.
* Każda akcja wychodząca jest szkicem do czasu zgody.

**Notatki mówcy:**
Wyobraź sobie biuro. Asystenci kładą teczki na biurko, a szef je podpisuje. ACOS robi to samo z pracą AI. Nic nie wychodzi samo, ani mail, ani płatność, ani podpis, ani publikacja.

## Slajd 4: Jak działa: pulpit, biuro i poranny raport

**Treść:**
* Ciemny motyw i stałe menu: Pulpit, Biuro, Skrzynka, Zespół AI, Raport, Ustawienia oraz Wszystkie moduły (ponad 60). Pasek KPI: Przychód, Pracownicy, Agenci AI, Czeka na Twoją zgodę.
* Biuro to mapa biura z działami i biurkami agentów, panel agenta oraz AI CEO Ania, która kieruje działami CMO, CRO, COO i CFO.
* 1000 portretów agentów AI, każdy z oznaczeniem AI. Firma rozwija się przez poziomy i XP.
* Poranny raport zbiera zmiany i sprawy wymagające człowieka.

**Notatki mówcy:**
Pulpit to jedno miejsce, w którym widać skalę pracy i kolejkę decyzji. W Biurze widzisz, gdzie pracują agenci, a każdy ma wyraźny znaczek AI, więc nikt nie pomyli go z człowiekiem. Poranny raport to briefing przed dniem pracy, a nie lawina powiadomień.

## Slajd 5: Skrzynka decyzji i Zatrudnij agenta AI

**Treść:**
* Skrzynka decyzji w trzech strefach: Krytyczne, Wymaga uwagi, Rutynowe.
* Każda decyzja ma podgląd skutku i dane źródłowe.
* Dla krytycznych celowe tarcie: otwórz 2 sekcje i odczekaj 3 sekundy.
* Skróty Alt+J/K/A/E/R, cofnięcie w 5 sekund i paczki zatwierdzeń.
* Zatrudnij agenta AI w 4 krokach: Rola, Persona, Uprawnienia, Podsumowanie, z biblioteki 418 person. Ostatnie słowo ma człowiek, a wysokie ryzyko wymaga drugiego czynnika (WebAuthn).

**Notatki mówcy:**
Skrzynka porządkuje decyzje według ryzyka, a każda pozycja pokazuje skutek i źródło. Przy krytycznych celowo dodajemy tarcie, żeby właściciel nie działał odruchowo. Zatrudnianie agenta prowadzi przez cztery kroki, ale decyzję zatwierdza człowiek. Przy wysokim ryzyku jeden klucz nie wystarcza, jak w sejfie.

## Slajd 6: Dzień z systemem

**Treść:**
* Faktura z KSeF jako szkic z podglądem skutku.
* Zapytanie klienta zamienione w szkic oferty.
* SMS do klienta wychodzi po zgodzie.
* Wersja mobilna z dolną nawigacją. Cały pokaz na danych syntetycznych (fikcyjna firma Medium Company).

**Notatki mówcy:**
Pokazuję typowy dzień: faktura, oferta, SMS. W każdym kroku człowiek zatwierdza efekt, zanim coś opuści system. System działa w trybie draft, a demo prowadzę na danych syntetycznych, więc oglądasz mechanikę, nie wynik na prawdziwej firmie.

## Slajd 7: Bezpieczeństwo i kontrola człowieka

**Treść:**
* Tryb draft: podpis tylko człowiek, agent próbujący podpisać dostaje odmowę, a próba trafia do audytu.
* Cztery oczy: zatrzymanie agenta klasy critical wymaga drugiego administratora.
* Kill switch jak czerwony przycisk w fabryce: tylko administrator, z powodem.
* Audyt jak księga bez wyrywanych kartek: łańcuch skrótów, kotwice poza bazą.

**Notatki mówcy:**
Zasada jest prosta: agent przygotowuje, człowiek decyduje. Kill switch zatrzymuje nowe zadania globalnie, dla jednego agenta albo dla jednego konektora. Audyt pozwala pokazać każdy krok. Dane osoby można nieodwracalnie unieczynnić przez zniszczenie jej klucza szyfrującego (crypto-shredding).

## Slajd 8: Wyniki testów

**Treść:**
* 112 przypadków prompt injection po polsku i angielsku, 112/112 zaliczone lokalnie.
* Provider deterministyczny, nie żywy model.
* Pion testowy: maskowanie danych osobowych, szkic, zatwierdzenie, spójny audyt.
* Czego to nie dowodzi: zachowania żywego modelu i skuteczności na prawdziwej firmie.

**Notatki mówcy:**
Wszystkie 112 przypadków przeszło, ale trzeba jasno powiedzieć, że test szedł na providerze deterministycznym. Widzimy poprawność logiki sterowania, a nie odporność prawdziwego modelu. To dowód konstrukcji, nie dowód skuteczności w realnym świecie.

## Slajd 9: Co działa

**Treść:**
* Rdzeń, panel po polsku, AI HR, kill switch, audyt.
* Szyfrowane kopie zapasowe, cotygodniowy test odtwarzania, monitoring z alertami.
* Instalator oraz API i MCP do sterowania z innych agentów.

**Notatki mówcy:**
To lista rzeczy gotowych w kodzie. Fundament stanowią rdzeń, audyt i kill switch. Do tego dochodzą kopie, test odtwarzania i monitoring.

## Slajd 10: Co jest wyłączone domyślnie

**Treść:**
* Wszystkie moduły działowe i integracje startują wyłączone.
* Eksport KSeF, import ERP, telefonia SIP i SMS (draft), silnik procesów.
* Przełączniki w panelu Ustawienia: alert_email, auto_accreditation, offsite_backup.
* Jak wyłączniki w bezpiecznej pozycji.

**Notatki mówcy:**
Domyślnie nic, co wysyła dane na zewnątrz albo działa bez człowieka, nie jest włączone. Włącza to administrator w panelu Ustawienia, a każda zmiana trafia do audytu. Auto-akredytacja nigdy nie dotyczy agenta klasy critical.

## Slajd 11: Uczciwy status

**Treść:**
* Faza implementacji w falach.
* Czternastodniowy test na prawdziwych danych jeszcze nie ruszył.
* Wartość biznesowa niezweryfikowana, KSeF sprawdzony na nagraniach syntetycznych.
* Na produkcji działa jeden agent, audyt zewnętrzny czeka na wybór audytora.

**Notatki mówcy:**
Mówię to wprost. Część elementów jest gotowa, a część przygotowana, ale niesprawdzona na żywych danych. Dane prawne, jak umowy powierzenia z dostawcami modeli, musi uzupełnić właściciel. System nie zastępuje decyzji człowieka.

## Slajd 12: Zaproszenie

**Treść:**
* [ADRES STRONY]
* Zobacz demo.
* Napisz, czy chcesz przetestować system na własnej firmie.

**Notatki mówcy:**
Jeśli opisany problem brzmi znajomo, wejdź na stronę i zobacz demo. Test na własnej firmie powie nam obojgu więcej niż kolejna prezentacja.

## English short pitch

ACOS (AI Company OS) is an operating system for a company run by AI roles and personas, where AI prepares the work and a human approves and signs. Every outgoing action (mail, payment, signature, publication) starts as a draft, and an agent that tries to sign is refused and logged. A kill switch, four-eyes control for critical agents and a hash-chained audit trail keep control with the owner. All optional modules and integrations are off by default. We ran 112 prompt-injection cases in Polish and English, all passing locally, but on a deterministic provider rather than a live model. Status: implementation phase, synthetic demo data, business value not yet verified on a real company.
