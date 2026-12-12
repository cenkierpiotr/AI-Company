# Szkic rejestru czynności przetwarzania (art. 30 RODO), instancja dogfoodingowa

Administrator: Piotr Cenkier (jednoosobowa działalność gospodarcza). Data: 2026-11-30. Status: szkic do weryfikacji prawnika.

Architektura: dane osobowe trafiają do skarbca i są szyfrowane kluczem per osoba. Pozostałe komponenty operują tylko na odwołaniach `pii_ref`.

## Czynności przetwarzania

| Czynność | Cel | Podstawa prawna | Kategorie osób |
|---|---|---|---|
| 1. Przyjmowanie zdarzeń z zewnętrznych źródeł (faktury, maile) | obsługa korespondencji i dokumentów | art. 6 ust. 1 lit. b i f | kontrahenci, klienci, ich przedstawiciele |
| 2. Szkice odpowiedzi przygotowywane przez agenta AI | usprawnienie obsługi korespondencji | art. 6 ust. 1 lit. b i f | nadawcy i adresaci korespondencji |
| 3. Kolejka zatwierdzeń (inbox) | nadzór człowieka nad propozycjami agenta | art. 6 ust. 1 lit. f | adresaci wiadomości, kontrahenci |
| 4. Dziennik audytu z łańcuchem skrótów | rozliczalność, integralność, bezpieczeństwo | art. 6 ust. 1 lit. f | osoby objęte zdarzeniami, operator |

## Kategorie danych

- Czynności 1-3: dane identyfikacyjne (imię, nazwisko, nazwa firmy), kontaktowe (adres e-mail, telefon), finansowe z faktur (kwoty, pozycje). W skarbcu, szyfrowane kluczem per osoba.
- Czynność 4: wyłącznie metadane (czas, typ zdarzenia, identyfikatory techniczne, odwołania `pii_ref`, skróty). Wpis audytu nie zawiera danych osobowych w postaci jawnej.

## Odbiorcy

- Dostawca hostingu i infrastruktury (podmiot przetwarzający, wymagana umowa powierzenia).
- Dostawca modelu językowego (podmiot przetwarzający) dla czynności 2, wymagana umowa powierzenia i zakaz trenowania na danych. Dane osobowe są redagowane przed przekazaniem do modelu.

## Transfery poza EOG

Zależą od wybranych dostawców infrastruktury i modelu językowego. Do weryfikacji, w razie transferu wymagany mechanizm z rozdziału V RODO (decyzja o odpowiednim stopniu ochrony lub standardowe klauzule umowne).

## Okres przechowywania (retencja)

- Skarbiec: do wygaśnięcia celu przetwarzania lub żądania usunięcia, usunięcie realizowane przez crypto-shredding.
- Inbox: do podjęcia decyzji, następnie tylko metadane audytowe bez danych osobowych.
- Audyt: metadane bez danych osobowych, okres do ustalenia (np. według terminów przedawnienia roszczeń).

## Środki techniczne i organizacyjne

- szyfrowanie pól kluczem per osoba i crypto-shredding,
- separacja danych osobowych (skarbiec) od zdarzeń, audytu i logów,
- redakcja danych osobowych przed przekazaniem do modelu językowego,
- obowiązkowe zatwierdzanie przez człowieka akcji zewnętrznych,
- kill-switch globalny,
- kontrola dostępu oparta na rolach,
- łańcuch skrótów w audycie, wykrywający modyfikacje.

## Realizacja praw osób

Prawo do usunięcia (art. 17) realizujemy przez zniszczenie klucza osoby (crypto-shredding): dane w skarbcu stają się nieodczytywalne. Łańcuch audytu pozostaje spójny, bo zawiera tylko skróty i odwołania `pii_ref`. Dostęp i sprostowanie (art. 15 i 16) realizujemy na podstawie odczytu ze skarbca kluczem osoby.

## Otwarte punkty do weryfikacji

1. Umowy powierzenia z dostawcami hostingu i modelu językowego oraz ich polityki retencji.
2. Mechanizm transferowy, jeśli dostawca przetwarza dane poza EOG.
3. Potrzeba oceny skutków dla ochrony danych (art. 35) ze względu na zastosowanie agentów AI.
4. Procedura zgłaszania naruszeń w terminie 72 godzin (art. 33).
5. Konkretne okresy retencji dla audytu i inboksu.
6. Stanowisko prawnika co do skuteczności crypto-shreddingu jako usunięcia danych w rozumieniu art. 17.

## Warstwa organizacyjna M2 (dopisek 2026-12-01)

| Czynność | Cel | Podstawa prawna | Kategorie osób |
|---|---|---|---|
| 5. Struktura organizacyjna, delegacje i zespoły | utrzymanie ról, zastępstw i składu zespołów | art. 6 ust. 1 lit. f | pracownicy, współpracownicy |
| 6. Zatwierdzenia ChatOps i powiadomienia push | zatwierdzanie operacyjne i powiadomienia | art. 6 ust. 1 lit. f | zatwierdzający |
| 7. Przekazania spraw (handover) | ciągłość obsługi, tylko identyfikatory UUID | art. 6 ust. 1 lit. f | pracownicy, kontrahenci |
| 8. Ochrona przed BEC | weryfikacja nadawców, rachunki jako skróty SHA-256 | art. 6 ust. 1 lit. f | dostawcy, nadawcy |
| 9. Rejestr incydentów | obowiązki z art. 33 RODO | art. 6 ust. 1 lit. c i f | osoby objęte naruszeniem |

Kategorie danych: identyfikatory, role, subskrypcje push, klucze publiczne WebAuthn. Retencja: czynności 5-8 przez okres niezbędny do celu, rejestr incydentów co najmniej 6 miesięcy, subskrypcje push do wycofania.

Nowe otwarte punkty: ocena skutków dla ChatOps i push, retencja subskrypcji push, polityka rejestru dostawców.

## Zastrzeżenie

To szkic roboczy do weryfikacji prawnika. Nie jest poradą prawną.
