# Umowa powierzenia przetwarzania danych osobowych - dostawca hostingowy

> SZKIC. Do wewnętrznego przeglądu i zatwierdzenia przez administratora oraz prawnika. Nie podpisywać bez weryfikacji prawnej.

Umowa zawarta na podstawie art. 28 ust. 3 rozporządzenia Parlamentu Europejskiego i Rady (UE) 2016/679 (RODO) oraz ustawy z dnia 10 maja 2018 r. o ochronie danych osobowych.

## 1. Strony

- **Powierzający (administrator):** [DO UZUPEŁNIENIA: nazwa, siedziba, KRS/CEIDG, NIP], reprezentowany przez [DO UZUPEŁNIENIA].
- **Przetwarzający (dostawca hostingu):** [DO UZUPEŁNIENIA: nazwa, siedziba, NIP], reprezentowany przez [DO UZUPEŁNIENIA].

## 2. Przedmiot umowy

2.1. Powierzający powierza Przetwarzającemu przetwarzanie danych osobowych w zakresie niezbędnym do świadczenia usług hostingowych, obejmujących:

a) hostowanie aplikacji (serwery obliczeniowe, środowisko uruchomieniowe, warstwa aplikacyjna),
b) hostowanie bazy danych PostgreSQL,
c) przechowywanie plików, logów systemowych oraz kopii zapasowych,
d) zapewnienie dostępu administracyjnego do infrastruktury w zakresie koniecznym do utrzymania sprawności działania.

2.2. Przetwarzający wykonuje wyłącznie czynności wynikające z niniejszej Umowy i pisemnych instrukcji Powierzającego. Zakazane jest samodzielne ustalanie celów lub sposobów przetwarzania.

## 3. Zakres danych

3.1. Przetwarzanie obejmuje wyłącznie dane identyfikacyjne i kontaktowe użytkowników systemu oraz dane techniczne (adres IP, identyfikator sesji, logi operacyjne).

3.2. Powierzający oświadcza, że nie przekazuje danych szczególnych kategorii w rozumieniu art. 9 RODO. W razie stwierdzenia takich danych Przetwarzający niezwłocznie zawiadamia Powierzającego i nie podejmuje dalszych czynności do czasu pisemnej instrukcji.

3.3. Przetwarzający nie wykonuje profilowania ani analizy treści. Dostęp do treści danych możliwy jest wyłącznie w trybie awaryjnym (incydent bezpieczeństwa, wadliwa migracja) za uprzednią pisemną zgodą Powierzającego.

## 4. Instrukcje Powierzającego

4.1. Przetwarzający przetwarza dane wyłącznie na udokumentowane instrukcje Powierzającego, w tym na niniejszą Umowę, załączniki oraz bieżące polecenia przekazane przez wyznaczony kontakt: [DO UZUPEŁNIENIA: e-mail lub system ticketowy].

4.2. Przetwarzający sprawdza, czy każda nowa instrukcja nie narusza RODO lub niniejszej Umowy. W razie wątpliwości niezwłocznie powiadamia Powierzającego.

## 5. Podwykonawcy

5.1. Wykaz podwykonawców (operatorzy centrów danych, dostawcy usług sieciowych) Przetwarzający określa w Załączniku nr 1, podając dla każdego: nazwę, adres, kraj siedziby, zakres czynności i lokalizację centrum danych.

5.2. Przetwarzający może powierzyć przetwarzanie podwykonawcom wyłącznie za uprzednią, pisemną zgodą Powierzającego. Przy zgodzie ogólnej (lista w Załączniku nr 1) Przetwarzający informuje o planowanych zmianach co najmniej 30 dni wcześniej; Powierzający może się sprzeciwić w terminie 14 dni.

5.3. Przetwarzający zobowiązuje każdego podwykonawcę do przestrzegania obowiązków odpowiadających treści niniejszej Umowy. Za działania podwykonawcy Przetwarzający odpowiada wobec Powierzającego jak za własne działania.

## 6. Obowiązki Przetwarzającego

6.1. **Poufność.** Osoby uprawnione do dostępu do danych zobowiązane są do zachowania poufności lub podlegają ustawowemu obowiązkowi zachowania tajemnicy.

6.2. **Środki techniczne i organizacyjne (art. 32 RODO).** Przetwarzający w szczególności:

a) stosuje szyfrowanie danych w spoczynku (AES-256 lub odpowiednik) oraz w ruchu (TLS 1.2 lub nowszy),
b) utrzymuje kopie zapasowe bazy danych i plików co najmniej raz na dobę, z oknem retencji nie mniejszym niż 30 dni,
c) wykonuje testy odtworzeniowe co najmniej raz na kwartał i dokumentuje wynik,
d) loguje operacje administracyjne i przechowuje logi przez minimum 12 miesięcy,
e) oddziela środowiska produkcyjne od testowych; dane produkcyjne nie są replikowane do środowisk testowych bez pseudonimizacji,
f) stosuje zasadę minimalnych uprawnień oraz wieloczynnikową weryfikację tożsamości operatorów,
g) chroni infrastrukturę przed atakami sieciowymi i aplikacyjnymi (segmentacja, firewall, ochrona DDoS),
h) instaluje poprawki bezpieczeństwa dla podatności krytycznych w terminie nie dłuższym niż 72 godziny.

6.3. **Zgłaszanie naruszeń.** Przetwarzający powiadamia Powierzającego o każdym naruszeniu ochrony danych osobowych w ciągu 24 godzin od stwierdzenia, przekazując: opis zdarzenia, kategorie i szacowaną liczbę osób, skutki, podjęte i proponowane środki.

6.4. **Pomoc w realizacji praw osób.** Przetwarzający pomaga Powierzającemu w realizacji praw osób, których dane dotyczą (art. 15 do 22 RODO), w terminie nie dłuższym niż 5 dni roboczych od otrzymania żądania.

6.5. **Audyt.** Powierzający lub osoba przez niego upoważniona przeprowadza audyt bezpieczeństwa i zgodności raz w roku, trwający do 5 dni roboczych, z 14-dniowym wyprzedzeniem, w godzinach pracy Przetwarzającego.

6.6. **Współpraca z nadzorem.** Przetwarzający udziela Powierzającemu informacji niezbędnych do wykazania zgodności z RODO i umożliwia dostęp do dokumentacji (polityka bezpieczeństwa, wyniki testów, certyfikaty).

## 7. Lokalizacja danych i transfery

7.1. Domyślnie dane przechowywane są na terytorium Europejskiego Obszaru Gospodarczego. Lokalizacje centrów danych podaje Załącznik nr 1.

7.2. Transfer poza EOG jest dopuszczalny wyłącznie do państwa objętego decyzją Komisji Europejskiej o odpowiednim poziomie ochrony albo po przedłożeniu standardowych klauzul umownych (decyzja wykonawcza (UE) 2021/914) i pisemnej zgodzie Powierzającego.

7.3. Zmiana lokalizacji centrum danych wymaga informacji z 30-dniowym wyprzedzeniem.

## 8. Retencja i zwrot danych

8.1. Okres przechowywania danych jest równy okresowi trwania Umowy plus 30 dni.

8.2. Po zakończeniu Umowy Przetwarzający w terminie 30 dni, według wyboru Powierzającego, zwraca dane w formacie przez niego określonym albo usuwa je trwale, niszczy kopie zapasowe i przekazuje pisemne oświadczenie o dokonaniu usunięcia lub zwrotu.

8.3. Obowiązek usunięcia nie dotyczy danych, których zachowanie wymaga obowiązującego prawa; Przetwarzający wskazuje zakres i podstawę ich zatrzymania.

## 9. Odpowiedzialność

9.1. Przetwarzający ponosi odpowiedzialność wobec Powierzającego za szkody wynikające z naruszenia RODO i niniejszej Umowy, w zakresie określonym w art. 82 RODO.

9.2. Za działania podwykonawców Przetwarzający odpowiada jak za własne.

9.3. Przetwarzający posiada ubezpieczenie od odpowiedzialności cywilnej o sumie gwarancyjnej nie niższej niż [DO UZUPEŁNIENIA: kwota] i udostępnia polisę na żądanie.

9.4. Odpowiedzialność Przetwarzającego ograniczona jest do [DO UZUPEŁNIENIA: kwota], z wyłączeniem rażącego naruszenia i winy umyślnej.

9.5. Umowa nie ogranicza praw osób, których dane dotyczą, do żądania odszkodowania bezpośrednio od Przetwarzającego.

## 10. Czas trwania i wypowiedzenie

10.1. Umowa wchodzi w życie z dniem podpisania i obowiązuje przez [DO UZUPEŁNIENIA: okres].

10.2. Każda ze Stron może wypowiedzieć Umowę ze skutkiem na koniec miesiąca kalendarzowego z 30-dniowym okresem wypowiedzenia, w formie pisemnej lub elektronicznej.

10.3. W razie rażącego naruszenia obowiązków Powierzający może wypowiedzieć Umowę ze skutkiem natychmiastowym.

10.4. Wypowiedzenie nie uchybia obowiązkom z pkt 6 i 8.

## 11. Prawo i jurysdykcja

11.1. Umową rządzi prawo polskie, w tym RODO i ustawa o ochronie danych osobowych.

11.2. Spory rozstrzyga sąd powszechny właściwy miejscowo dla siedziby Powierzającego.

11.3. W razie sprzeczności prymat mają przepisy RODO.

## 12. Postanowienia końcowe

12.1. Zmiany Umowy wymagają formy pisemnej pod rygorem nieważności.

12.2. Powiadomienia są skuteczne po przekazaniu w formie pisemnej (papier lub e-mail na adresy z pkt 1) z potwierdzeniem otrzymania.

12.3. Nieważność jednego postanowienia nie wpływa na ważność pozostałych.

## Podpisy

**Powierzający:** [DO UZUPEŁNIENIA: imię, nazwisko, funkcja, data, podpis]

**Przetwarzający:** [DO UZUPEŁNIENIA: imię, nazwisko, funkcja, data, podpis]

**Załączniki:** nr 1 (wykaz podwykonawców i lokalizacji centrów danych), nr 2 (minimalny zakres środków bezpieczeństwa i SLA).
