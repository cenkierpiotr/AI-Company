# Opis strony produktowej AI Company OS

Status: tekst do akceptacji. Adres strony jako placeholder: [ADRES STRONY].

## Hero

### AI Company OS (ACOS)

System operacyjny firmy, w którym AI przygotowuje pracę, a człowiek podejmuje decyzje. Każda propozycja i każde zatwierdzenie zostawia ślad.

Przycisk: **Zobacz demo**

## Problem

AI szybko pisze i działa, ale kto decyduje? Praca rozprasza się po wielu narzędziach i nie wiadomo, co było propozycją, co zostało zatwierdzone, a co wyszło na zewnątrz. ACOS oddziela przygotowanie od zgody. To nie firma bez ludzi: AI niesie wolumen, człowiek niesie osąd.

## Jak działa

ACOS działa jak biuro z asystentami AI: asystenci przygotowują pracę, szef podpisuje.

1. AI przygotowuje szkic (mail, ofertę, fakturę, SMS).
2. Szkic trafia do skrzynki decyzji (strefy Krytyczne, Wymaga uwagi, Rutynowe): tak, nie albo popraw.
3. Człowiek zatwierdza lub poprawia.
4. Audyt zapisuje decyzję i zmianę.

Zaczynasz od małego zespołu. AI HR proponuje kolejne role z biblioteki 418 person, a każde zatrudnienie wymaga Twojej zgody.

## Interfejs: biuro, które widać

* **Ciemny motyw** i czytelne menu: Pulpit, Biuro, Skrzynka, Zespół AI, Raport, Ustawienia oraz Wszystkie moduły (ponad 60).
* **Biuro** to mapa biura z działami i biurkami agentów, panel agenta oraz AI CEO Ania, która kieruje działami.
* **Zespół AI** to 1000 portretów agentów AI, każdy z wyraźnym oznaczeniem "AI", żeby nie pomylić agenta z człowiekiem.
* **Skrzynka decyzji** dzieli sprawy na strefy Krytyczne, Wymaga uwagi i Rutynowe, pokazuje podgląd skutku i dane źródłowe. Dla spraw krytycznych działa celowe tarcie: trzeba otworzyć 2 sekcje i odczekać 3 sekundy. Do tego skróty Alt+J/K/A/E/R, cofnięcie w 5 sekund i paczki zatwierdzeń dla rutyny.
* **Zatrudnij agenta AI** w 4 krokach: Rola, Persona, Uprawnienia, Podsumowanie. Ostatnie słowo ma człowiek.
* **Poziomy firmy i XP** dodają odrobinę grywalizacji, a **kill switch** wymaga powodu i potwierdzenia.
* **Telefon** działa z dolną nawigacją, a interfejs spełnia WCAG 2.1/2.2 AA.
* **Demo** działa na danych syntetycznych fikcyjnej firmy Medium Company.

AI przygotowuje szkice, człowiek zatwierdza. System działa w trybie draft i nie został zweryfikowany na prawdziwej firmie.

## Bezpieczeństwo

- **Polityki akceptacji.** Ty ustawiasz, które rodzaje akcji agent wykonuje sam, a które czekają na Twoją zgodę. Podpis składa wyłącznie człowiek: agent, który spróbuje podpisać, dostaje odmowę, a próba trafia do audytu. Obecnie system działa w trybie draft (wszystko czeka na zgodę), a polityki są przyjęte decyzją i czekają na wdrożenie.
- **Drugi klucz do sejfu.** Pozycje wysokiego ryzyka wymagają drugiego czynnika (WebAuthn).
- **Cztery oczy.** Zatrzymanie agenta klasy critical wymaga drugiego administratora.
- **Czerwony przycisk.** Kill switch zatrzymuje nowe zadania globalnie, dla agenta lub dla konektora. Używa go tylko administrator i podaje powód.
- **Księga bez wyrywanych kartek.** Wpisy audytu są połączone łańcuchem skrótów i kotwiczone poza bazą.
- **Prywatność.** Crypto-shredding: zniszczenie klucza szyfrującego osoby czyni jej dane nieczytelnymi.

## Co działa i co jest wyłączone domyślnie

**Działa:** rdzeń, panel po polsku, AI HR z biblioteką 418 person, kill switch, audyt, szyfrowane kopie zapasowe, cotygodniowy test odtwarzania, monitoring z alertami, instalator, API i MCP.

**Wyłączone domyślnie:** wszystkie moduły działowe i integracje: eksport KSeF, import ERP, telefonia SIP i SMS (draft), silnik procesów oraz przełączniki alert_email, auto_accreditation i offsite_backup. Włącza je administrator w panelu Ustawienia, a każda zmiana trafia do audytu. To jak wyłączniki w bezpiecznej pozycji.

## Uczciwy status

- Faza implementacji w falach.
- Czternastodniowy test na prawdziwych danych nie wystartował.
- Demo działa na danych syntetycznych (fikcyjna firma).
- Wartość biznesowa jest niezweryfikowana.
- KSeF sprawdzony na nagraniach syntetycznych.
- 112 przypadków prompt injection przeszło lokalnie, na providerze deterministycznym, nie na żywym modelu.
- Na produkcji działa jeden agent, audyt zewnętrzny czeka na wybór audytora.

## FAQ

**1. Czy AI podpisuje za mnie?**
Nie. Podpis składa wyłącznie człowiek. Agent, który próbuje podpisać, dostaje odmowę, a próba trafia do audytu.

**2. Czy mogę zatrzymać agenta?**
Tak. Kill switch zatrzymuje nowe zadania globalnie, dla jednego agenta albo dla jednego konektora. Używa go administrator i musi podać powód.

**3. Co jeśli AI się pomyli?**
Ty ustawiasz, gdzie chcesz akceptować. Tam, gdzie akceptacja jest włączona, widzisz podgląd skutku i zatwierdzasz albo poprawiasz, zanim cokolwiek wyjdzie. Reszta idzie automatem w ramach limitów, a każda decyzja zostaje w audycie. Obecnie system działa w trybie draft, czyli wszystko czeka na Twoją zgodę.

**4. Czy to działa na prawdziwej firmie?**
Uczciwie: czternastodniowy test na prawdziwych danych jeszcze nie ruszył. Demo jest na danych syntetycznych, a wartość biznesowa nie jest zweryfikowana.

**5. Czy dane są bezpieczne?**
Kopie zapasowe są szyfrowane, audyt ma łańcuch skrótów, a crypto-shredding pozwala unieczynnić dane osoby. Baza nie używa RLS, izolacja opiera się na rolach i uprawnieniach. Audyt zewnętrzny czeka na wybór audytora.

**6. Co jest domyślnie wyłączone?**
Wszystkie moduły działowe i integracje. Włącza je administrator w panelu Ustawienia.

**7. Co z KSeF?**
KSeF to państwowy system faktur. Eksport do KSeF jest domyślnie wyłączony, a integrację sprawdzono na nagraniach syntetycznych.

**8. Jak zacząć?**
Zobacz demo na [ADRES STRONY] i napisz, czy chcesz przetestować system. Start jest lekki, a kolejne role dokłada AI HR za Twoją zgodą.

**9. Czy to działa na telefonie?**
Tak. Na telefonie interfejs ma dolną nawigację, a skrzynkę decyzji obsługujesz tak samo jak na komputerze. Demo działa na danych syntetycznych.

**10. Czy interfejs jest dostępny dla osób z niepełnosprawnościami?**
Interfejs jest projektowany pod WCAG 2.1/2.2 AA, a automatyczny test dostępności nie wykazał naruszeń. To nie zastępuje testów z udziałem użytkowników.

## CTA

Zobacz demo i sprawdź, co jest włączone, a co czeka za wyłącznikiem: **[ADRES STRONY]**. Chcesz przetestować na własnej firmie? Napisz.

## English: repo description

AI Company OS (ACOS): an operating system for a company run by AI roles and personas, where a human approves and signs. Outgoing actions are drafts, with a kill switch and hash-chained audit. Optional modules are off by default. Implementation phase, synthetic demo data.
