# Cel zamierzony systemu AI Company OS (M0)

Data: 2026-11-30. Zakres: instancja dogfoodingowa. Status: szkic roboczy do weryfikacji prawnika.

## 1. Opis systemu

AI Company OS to platforma orkiestracji agentów AI w firmie, oparta na zdarzeniach. Zdarzenia z zewnętrznych źródeł uruchamiają procesy, które przydzielają zadania agentom. Agent nie wykonuje akcji zewnętrznych samodzielnie, tylko proponuje intencje. Intencje, dla których człowiek ustawił zatwierdzanie (polityki akceptacji, ADR-0025), trafiają do inboksu, gdzie człowiek je zatwierdza lub odrzuca; pozostałe są wykonywane automatem w granicach polityki, limitów i twardych podłóg, z pełnym audytem. Do czasu wdrożenia polityk wszystkie intencje trafiają do inboksu (tryb draft).

Mechanizmy systemu (zaimplementowane w M0):

- poziom autonomii L1: agent przygotowuje wyłącznie szkice, bez wykonywania akcji zewnętrznych,
- dziennik audytu z łańcuchem skrótów (zmiana lub usunięcie wpisu jest wykrywalne),
- dane osobowe w skarbcu, w pozostałych komponentach tylko odwołania `pii_ref`,
- szyfrowanie pól kluczem per osoba i crypto-shredding (po zniszczeniu klucza dane są nieodczytywalne, łańcuch audytu pozostaje spójny),
- kill-switch wstrzymujący przetwarzanie,
- oznaczanie pochodzenia treści (taint): treści z zewnątrz wymagają podglądu przez człowieka przed zatwierdzeniem.

## 2. Cel zamierzony

System służy do wsparcia obsługi dokumentów i korespondencji firmowej: kategoryzacji przychodzących zdarzeń (np. faktur), ekstrakcji metadanych, przygotowywania szkiców odpowiedzi. Wynik pracy agenta podlega decyzji człowieka tam, gdzie człowiek ją włączył w politykach akceptacji; pozostałe wyniki są w pełni audytowane i objęte limitami.

System nie służy do:

- wysyłania korespondencji lub publikacji treści w trybie automatycznym tam, gdzie człowiek nie ustawił takiej polityki, oraz do osób bez wymaganej zgody lub z wpisem na liście wykluczeń,
- podejmowania wiążących decyzji prawnych, finansowych lub administracyjnych,
- oceny, profilowania lub monitorowania pracowników, współpracowników i kandydatów,
- przetwarzania danych biometrycznych,
- zastosowań w infrastrukturze krytycznej, medycynie i wymiarze sprawiedliwości.

## 3. Klasyfikacja na gruncie AI Act

Rozporządzenie (UE) 2024/1689. System nie jest systemem wysokiego ryzyka. Wykluczenie z Załącznika III pkt 4 (zatrudnienie, zarządzanie pracownikami, dostęp do samozatrudnienia) wynika z tego, że system:

- nie podejmuje ani nie wspiera decyzji o rekrutacji, selekcji, awansach i rozwiązaniu stosunku pracy,
- nie przydziela zadań na podstawie zachowania lub cech osobistych,
- nie monitoruje i nie ocenia wydajności ani zachowania osób wykonujących pracę.

Zasady przejrzystości (art. 50) i nadzoru ludzkiego (art. 14) stosujemy jako dobrą praktykę, mimo braku klasyfikacji wysokiego ryzyka: treści agenta są oznaczone (także w treści wychodzącej, bez możliwości wyłączenia przez politykę), a człowiek może zmienić lub odrzucić każdą propozycję oczekującą na zgodę, zmienić politykę w każdej chwili i zatrzymać system kill switchem.

## 4. Role

- Instancja dogfoodingowa: Piotr Cenkier jest jednocześnie dostawcą (projekt, wytwarzanie i utrzymanie systemu) oraz stosującym (operacyjne użycie we własnej działalności, nadzór i zatwierdzanie).
- Przyszłe wdrożenia u klientów: Piotr Cenkier jako dostawca, klient jako stosujący odpowiedzialny za zgodność użycia z celem zamierzonym.

## 5. Środki nadzoru ludzkiego i bezpieczeństwa

- zatwierdzenie w inboksie dla kategorii ustawionych przez człowieka na `require_approval` (domyślnie wszystkie na instancjach istniejących i w trybie draft; zawsze dla `data_deletion`; domyślnie dla `payment` i `tax_filing` do osobnego, jawnego potwierdzenia właściciela),
- twarde bezpieczniki niezależne od polityk: kill switch, e-podpis tylko człowiek, kwarantanna treści niezaufanych, limity, etykiety AI, zgody i lista wykluczeń,
- podgląd treści dla zdarzeń o niezaufanym pochodzeniu,
- audyt wszystkich decyzji agentów i człowieka,
- kill-switch globalny,
- brak jawnych danych osobowych w zdarzeniach, audycie i logach agenta.

## 6. Warunki ponownego przeglądu klasyfikacji

Klasyfikację trzeba przejrzeć ponownie, gdy: podniesiemy autonomię powyżej L1, dodamy funkcje dotyczące kadr, rekrutacji lub oceny pracowników (ryzyko aktywacji Załącznika III pkt 4), udostępnimy system klientom, zaczniemy przetwarzać dane szczególnych kategorii lub biometryczne, albo opublikowane zostaną nowe wytyczne organów nadzoru.

## 7. Zastrzeżenie

Dokument jest wewnętrznym szkicem technicznym, nie stanowi porady prawnej ani deklaracji zgodności. Wymaga weryfikacji przez prawnika specjalizującego się w prawie nowych technologii.

## 8. Warstwa organizacyjna M2

M2 dodaje osoby i agenty w strukturze, zespoły, delegacje (zastępstwa), zatwierdzanie przez ChatOps, batch inbox, handover, komunikację agent-agent, ochronę przed BEC i zegar incydentów. Człowiek pozostaje właścicielem decyzji, a agent działa w granicach akredytacji i uprawnień.

System nadal nie służy do oceny pracowników:

- nie ma raportów ani rankingów per osoba,
- agent nie jest przełożonym człowieka,
- zadania przydzielamy według akredytacji i uprawnień, nie według cech osobistych.

Klasyfikacja z Załącznika III pkt 4 pozostaje bez zmian. Ponowny przegląd jest wymagany przy zmianie modelu ról lub delegacji, dodaniu jakiejkolwiek oceny per osoba, zmianie zasad komunikacji agent-agent lub zmianie wytycznych. Mapa kontroli: `docs/compliance/m2-control-map.md`.
