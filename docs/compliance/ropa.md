# Rejestr czynnosci przetwarzania (ROPA, art. 30 RODO)

Dokument GENEROWANY z `apps/core/src/compliance/processing-registry.ts`. Nie edytuj recznie: zmien rejestr i uruchom `UPDATE_ROPA=1 pnpm test:unit --run apps/core/test/compliance/ropa-sync.test.ts`.

Administrator: Piotr Cenkier (jednoosobowa dzialalnosc gospodarcza). Status: WYMAGA PRZEGLADU PRAWNIKA przed uznaniem za wiazacy.

| ID | Modul | Cel | Podstawa prawna | Osoby | Kategorie danych | Odbiorcy | Retencja | AI |
|---|---|---|---|---|---|---|---|---|
| ROPA-01 | p2p/ingest | Przyjmowanie i ewidencja faktur oraz korespondencji handlowej | art. 6 ust. 1 lit. b i c RODO (umowa, obowiazek prawny) | kontrahenci, przedstawiciele kontrahentow | identyfikacyjne (NIP, nazwa), kontaktowe, transakcyjne | hosting, dostawca modelu jezykowego (po redakcji PII), KSeF | 5 lat od konca roku podatkowego (+ zapas roku) | tak |
| ROPA-02 | ledger | Ksiegi rachunkowe i ewidencja ksiegowa (tylko odwolania nieprzejrzyste do kontrahentow) | art. 6 ust. 1 lit. c RODO (ustawa o rachunkowosci, ordynacja podatkowa) | kontrahenci | odwolania nieprzejrzyste partnerRef, kwoty | hosting, biuro rachunkowe | 5 lat od konca roku obrotowego (+ zapas roku) | nie |
| ROPA-03 | outbound/inbox | Szkice korespondencji przygotowywane przez agentow AI i ich zatwierdzanie przez czlowieka | art. 6 ust. 1 lit. b i f RODO | adresaci i nadawcy korespondencji | identyfikacyjne, kontaktowe, tresc korespondencji | hosting, dostawca modelu jezykowego (po redakcji PII), dostawca poczty | do podjecia decyzji, potem tylko metadane audytowe | tak |
| ROPA-04 | audit | Dziennik audytu (rozliczalnosc, integralnosc, bezpieczenstwo) | art. 6 ust. 1 lit. f RODO | operatorzy, osoby objete zdarzeniami | metadane zdarzen, identyfikatory techniczne, odwolania pii_ref | hosting | min. 6 miesiecy (AI Act art. 12), docelowo do przedawnienia roszczen | nie |
| ROPA-05 | hr | Rekrutacja: kandydaci i oceny wstepne | art. 6 ust. 1 lit. b i a RODO, art. 22(1) KP | kandydaci | identyfikacyjne, kontaktowe, CV | hosting, dostawca modelu jezykowego (po redakcji PII) | do zakonczenia rekrutacji, najdluzej 180 dni lub do wycofania zgody na przyszle rekrutacje | tak |
| ROPA-06 | payroll | Listy plac, ewidencja czasu pracy, rozliczenia skladek i podatku | art. 6 ust. 1 lit. b i c oraz art. 9 ust. 2 lit. b RODO (KP, ustawa o SUS, ordynacja podatkowa) | pracownicy, zleceniobiorcy | identyfikacyjne, wynagrodzenia, czas pracy, nieobecnosci | ZUS, urzad skarbowy, biuro rachunkowe, hosting | 10 lat od konca roku zakonczenia stosunku pracy (+ zapas roku) | nie |
| ROPA-07 | crm | Kontakty handlowe i zgody marketingowe | art. 6 ust. 1 lit. a i f RODO; art. 172 Prawa telekomunikacyjnego | klienci, potencjalni klienci | identyfikacyjne, kontaktowe, historia zgod | hosting, dostawca poczty | do wycofania zgody lub sprzeciwu; dziennik zgod do przedawnienia roszczen | tak |
| ROPA-08 | leadgen | Pozyskiwanie leadow B2B z publicznych rejestrow | art. 6 ust. 1 lit. f RODO (zrodlo z jawna podstawa) | przedstawiciele firm | firma, kontaktowe sluzbowe | hosting | wg zrodla, max 730 dni | tak |
| ROPA-09 | whistleblowing | Przyjmowanie i obsluga zgloszen naruszen (sygnalisci) | art. 6 ust. 1 lit. c RODO (ustawa o ochronie sygnalistow) | sygnalisci, osoby, ktorych dotyczy zgloszenie | tresc zgloszenia, dane kontaktowe (opcjonalnie) | hosting | 3 lata po zakonczeniu postepowania (art. 29 ustawy o ochronie sygnalistow) | nie |
| ROPA-10 | bhp-esg | Dokumentacja wypadkowa i szkolenia BHP | art. 6 ust. 1 lit. c oraz art. 9 ust. 2 lit. b RODO (KP, przepisy BHP) | pracownicy | odwolanie person_ref, kategoria i ciezkosc zdarzenia | hosting, PIP (na zadanie) | 10 lat (+ zapas roku) | nie |
| ROPA-11 | insurance | Ewidencja polis i szkod | art. 6 ust. 1 lit. b i f RODO | ubezpieczeni, poszkodowani | identyfikacyjne, dane o szkodzie | ubezpieczyciel, hosting | do przedawnienia roszczen (min. 3 lata od wygasniecia polisy) | nie |
| ROPA-12 | documents/legal | Umowy, dokumenty i podpisy wewnetrzne | art. 6 ust. 1 lit. b i f RODO | strony umow, podpisujacy | identyfikacyjne, tresc umow, skroty podpisow | hosting | wg klasy retencji dokumentu (umowy: do przedawnienia, ksiegowe: 5 lat) | tak |
| ROPA-13 | agent-identity | Syntetyczne tozsamosci agentow AI (nazwa, wygenerowane zdjecie) | art. 6 ust. 1 lit. f RODO (brak danych realnych osob; zdjecia syntetyczne z etykieta AI) | brak realnych osob (tozsamosci syntetyczne) | obraz syntetyczny, nazwa roli | dostawca generowania obrazow (Omnius) | do wycofania agenta | tak |
| ROPA-14 | webhooks/channels | Wysylka zdarzen do zewnetrznych odbiorcow i kanaly komunikacji (SMS, telefonia) | art. 6 ust. 1 lit. b i f RODO | odbiorcy zdarzen, rozmowcy | identyfikatory techniczne, tresc zdarzenia, numer telefonu | odbiorcy z allowlisty, operator telekomunikacyjny | dostawy: 90 dni; dziennik: wg audytu | tak |

## Srodki techniczne i organizacyjne per czynnosc

- ROPA-01: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow
- ROPA-02: niezmiennosc dziennika (triggery, REVOKE), cztery oczy, audyt
- ROPA-03: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow, etykieta AI (art. 50 AI Act), nadzor czlowieka
- ROPA-04: append-only w bazie, lancuch skrotow, kotwica WORM
- ROPA-05: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow, decyzje o zatrudnieniu tylko czlowiek
- ROPA-06: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow, zatwierdzanie tylko czlowiek
- ROPA-07: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow, dziennik zgod append-only
- ROPA-08: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow
- ROPA-09: poufnosc tozsamosci, ograniczony dostep
- ROPA-10: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow
- ROPA-11: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow
- ROPA-12: szyfrowanie pol kluczem per osoba (crypto-shredding), separacja skarbca PII, kontrola dostepu RBAC, audyt z lancuchem skrotow
- ROPA-13: etykieta AI (metadane, naglowki, UI), kontrola podobienstwa do realnych osob
- ROPA-14: allowlista, podpis HMAC, fail-closed, zgody i okna kontaktu

## Uwagi wspolne

- Prawo do usuniecia (art. 17) realizowane przez crypto-shredding; obowiazek archiwizacji (ksiegi, plac, BHP) przewaza nad zadaniem usuniecia na czas ustawowy, odmowa jest odnotowywana. Podstawy retencji: `docs/compliance/retencja-ustawowa.md`.
- Transfery poza EOG zaleza od dostawcow; wymagane SCC lub decyzja adekwatnosci (rozdzial V RODO).
- Ocena skutkow: `docs/compliance/dpia.md`.
