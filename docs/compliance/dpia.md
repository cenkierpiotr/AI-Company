# Ocena skutków dla ochrony danych (DPIA) dla systemu AI Company OS (ACOS)

> **STATUS: wygenerowano z pomocą AI (codiX, Deepseek), WYMAGA PRZEGLĄDU PRAWNIKA przed uznaniem za wiążący.**

| Pole | Wartość |
|---|---|
| Administrator | Piotr Cenkier, jednoosobowa działalność gospodarcza |
| System | AI Company OS (ACOS), platforma z do 1000 syntetycznych agentów AI |
| Wersja dokumentu | 0.1 (projekt) |
| Data sporządzenia | 2026-12-07 |
| Podstawa prawna | art. 35 RODO; obowiązki przejrzystości art. 50 AI Act |
| Decyzja właściciela | 2026-12-06: DPIA Go, pełna treść |
| Rejestr czynności | `docs/compliance/ropa.md` (generowany z kodu) |
| Retencje | `docs/compliance/retencja-ustawowa.md` |

Dokument opisuje właściwości systemu zadeklarowane przez administratora. Nie jest opinią prawną.

---

## 1. Opis operacji przetwarzania i celów

### 1.1 Kontekst

ACOS to platforma, w której działalność gospodarcza administratora jest wspierana przez do 1000 syntetycznych agentów AI (praca analityczna, redakcyjna, ewidencyjna, komunikacyjna). Kluczowa cecha architektury: człowiek ustawia w politykach akceptacji (ADR-0025), które kategorie akcji zewnętrznych wymagają jego zgody, a które agent wykonuje automatem, w granicach limitów i twardych podłóg. Stan obecny kodu to tryb draft: wysyłka poczty, księgowanie, płatności i zatwierdzenia przechodzą przez inbox człowieka, z kontrolą "cztery oczy". Podpisy składa wyłącznie człowiek. Po wdrożeniu polityk nowe instalacje domyślnie dają agentom swobodę (preset Pełna swoboda), a istniejące zostają przy akceptacji; płatności i deklaracje urzędowe wymagają zgody do czasu osobnego, jawnego potwierdzenia właściciela. Zewnętrzne adaptery (bank, KSeF, poczta) są nadal atrapami do osobnej decyzji właściciela. System ma globalny kill-switch i ciszę nocną.

Administrator jest jedyną osobą decyzyjną, co ma znaczenie dla proporcjonalności i skuteczności zasady czterech oczu (sekcja 2.7, ryzyko R13).

### 1.2 Kategorie osób

1. Pracownicy i osoby współpracujące (umowy o pracę, B2B, zlecenia).
2. Kandydaci w rekrutacjach.
3. Klienci i kontrahenci, w tym osoby fizyczne prowadzące działalność.
4. Osoby kontaktowe po stronie kontrahentów (dane służbowe).
5. Sygnaliści i osoby, których zgłoszenie dotyczy.
6. Osoby objęte dokumentacją BHP i powypadkową.
7. Ubezpieczeni i osoby zgłaszające szkody.
8. Odbiorcy komunikacji (e-mail, SMS, telefonia).

### 1.3 Architektura ochrony danych

- Skarbiec PII szyfrowany kluczem per osoba (crypto-shredding); pozostałe komponenty operują na odwołaniach `pii_ref`.
- Redakcja PII przed wysłaniem do zewnętrznych dostawców LLM; wysyłka PII wymaga podpisanej umowy powierzenia (bramka DPA, fail-closed).
- Dziennik audytu append-only z łańcuchem skrótów, bez PII.
- Inbox zatwierdzeń (dla kategorii z trybem `require_approval`), cztery oczy dla płatności (ustawienie), kill-switch globalny, cisza nocna.
- Polityki akceptacji: audyt każdej akcji automatycznej z wersją polityki, limity godzinowe, dobowe i kwotowe, degradacja po incydencie, zapis zgody właściciela przy luzowaniu kategorii wysokiego ryzyka (`approval_consents`).
- Webhooki wychodzące tylko z allowlisty, podpisane HMAC; kanały SMS i telefonia objęte zgodami i oknami kontaktu.
- Etykieta AI (art. 50 AI Act): poczta, PDF, zdjęcia agentów, a od tej fali także odpowiedzi API, Pulpit, eksporty i webhooki.

### 1.4 Moduły i cele

Pełny wykaz czynności wraz z podstawami, odbiorcami i retencją: `docs/compliance/ropa.md` (ROPA-01 do ROPA-14). Moduły: faktury P2P i KSeF, księga główna, HR i rekrutacja, płace, CRM ze zgodami, leadgen B2B, whistleblowing, BHP, ubezpieczenia, dokumenty i podpisy, tożsamości syntetyczne agentów, webhooki i kanały.

### 1.5 Odbiorcy

Dostawcy modeli LLM (także poza EOG), hosting i poczta, KSeF, biuro rachunkowe, ZUS i urząd skarbowy, ubezpieczyciele, operatorzy SMS i telefonii. Odbiorca wymagający dostępu do PII przechodzi bramkę DPA.

### 1.6 Retencja

| Kategoria | Okres | Podstawa |
|---|---|---|
| Księgi i dokumenty księgowe | 5 lat (+ zapas roku) | ustawa o rachunkowości, ordynacja podatkowa |
| Akta płacowe i pracownicze | 10 lat (+ zapas roku) | Kodeks pracy, ustawa o SUS |
| Dokumentacja powypadkowa | 10 lat (+ zapas roku) | przepisy BHP |
| Zgłoszenia sygnalistów | 3 lata po zakończeniu postępowania | ustawa o ochronie sygnalistów |
| Rekrutacja | 180 dni | zgoda, art. 22(1) KP |

Szczegóły i testy: `docs/compliance/retencja-ustawowa.md`.

---

## 2. Ocena konieczności i proporcjonalności

ACOS przetwarza dane osobowe w ramach jednoosobowej działalności gospodarczej. Ocena obejmuje każdą czynność przetwarzania osobno. Agenci syntetyczni nie są odrębnymi administratorami ani odbiorcami; są elementem narzędzia, którego działania muszą mieścić się w zatwierdzonym celu, podstawie prawnej i zakresie danych.

### 2.1 Podstawy prawne

Podstawę przypisuje się do konkretnej czynności. W rekrutacji co do zasady art. 6 ust. 1 lit. c RODO w związku z art. 22(1) Kodeksu pracy (do weryfikacji), w zakresie danych szczególnych kategorii art. 9 ust. 2 lit. b. W aktach płacowych art. 6 ust. 1 lit. c w związku z przepisami podatkowymi, ubezpieczeniowymi i prawa pracy, a dla danych o zdrowiu art. 9 ust. 2 lit. b. W BHP art. 6 ust. 1 lit. c i art. 9 ust. 2 lit. b. W księgach art. 6 ust. 1 lit. c. W obsłudze sygnalistów art. 6 ust. 1 lit. c w związku z ustawą o ochronie sygnalistów. Zgoda nie jest podstawą domyślną. Art. 6 ust. 1 lit. f stosuje się po teście równowagi. Bramka DPA blokuje przekazanie PII do LLM, jeśli brakuje umowy powierzenia.

### 2.2 Minimalizacja i ograniczenie celu

Dane trafiają do skarbca PII i są redagowane przed użyciem przez agentów i LLM. Agenci otrzymują tylko zakres niezbędny do zadania. Ponowne wykorzystanie danych (trenowanie modeli, analityka) wymaga odrębnej oceny i podstawy. Stosuje się kontrolę dostępu, rejestrowanie operacji i rozdział środowisk.

### 2.3 Ograniczenie przechowywania

Księgi 5 lat, akta płacowe 10 lat, dokumentacja BHP 10 lat, sygnaliści 3 lata, rekrutacja 180 dni. Po upływie okresu dane są usuwane, a w skarbcu PII następuje crypto-shredding. Przy obowiązku archiwizacji usunięcie jest wstrzymane do końca okresu ustawowego. Odstępstwa wymagają uzasadnienia i drugiego podpisu.

### 2.4 Prawa osób

Realizacja art. 12-22 RODO opiera się na identyfikacji danych w skarbcu PII i rejestrze czynności. Skarbiec umożliwia dostęp, sprostowanie, ograniczenie i przenoszenie. Usunięcie następuje przez crypto-shredding z zachowaniem obowiązków archiwizacyjnych. Sprzeciw i skargi obsługuje człowiek.

### 2.5 Transfery poza EOG

Dopuszczalne wyłącznie na podstawie rozdziału V RODO (decyzja o adekwatności, SCC lub inna podstawa), po ocenie skutków transferu (TIA) i ze środkami uzupełniającymi. Redakcja PII przed LLM zmniejsza zakres przekazywanych danych. Dokumentuje się odbiorcę, kraj i mechanizm.

### 2.6 Art. 22 RODO

Domyślnie ACOS nie podejmuje decyzji wywołujących skutki prawne lub istotnie wpływających na osobę: do czasu wdrożenia polityk wszystko jest szkicem, a po wdrożeniu kategorie dotyczące osób (`hr_hiring`, rekrutacja i płace, `contract_legal`) pozostają w trybie `require_approval`, a decyzje wobec osób fizycznych (kandydaci, pracownicy) wymagają człowieka niezależnie od presetu. Tryb `auto` w kategoriach, które mogą dotyczyć osób (np. `email_external` do klientów i leadów), jest zautomatyzowanym przetwarzaniem, a nie decyzją w rozumieniu art. 22, o ile nie wywołuje skutków prawnych ani istotnie podobnych. Przed włączeniem `auto` w kategorii potencjalnie objętej art. 22 należy ocenić podstawę z ust. 2 i zabezpieczenia z ust. 3: informację o zautomatyzowanym przetwarzaniu, możliwość żądania interwencji człowieka, wyrażenia stanowiska i zakwestionowania wyniku. System zapisuje regułę, która zdecydowała (identyfikator i wersja polityki w audycie), co umożliwia wyjaśnienie decyzji. Oznaczanie treści AI (art. 50 AI Act) pozostaje twardym bezpiecznikiem niezależnym od trybu. Punkt do przeglądu prawnika (plan, etap 0.2).

### 2.7 Jednoosobowy administrator i zewnętrzny drugi podpis

Administratorem jest Piotr Cenkier. Rozdział obowiązków uzupełnia zewnętrzny drugi podpis dla operacji wysokiego ryzyka: zwolnienie PII ze skarbca, zmiana konfiguracji agentów, wyjątki w bramce DPA, transfery poza EOG, odstępstwa retencyjne, odmowa praw osób, zatwierdzenie list płac. Drugi sygnatariusz jest związany poufnością, a przy przetwarzaniu danych wymagana jest umowa z art. 28 RODO.

---

## 3. Identyfikacja i ocena ryzyk

Ocena jakościowa. Prawdopodobieństwo (P) i waga (W) w skali 1-3; poziom = P x W: niski 1-2, średni 3-5, wysoki 6-9.

| ID | Opis | Źródło | P | W | Poziom |
|---|---|---|---|---|---|
| R1 | Profilowanie osób przez pamięć i historię interakcji | logi, embeddingi, historia | 2 | 3 | wysoki |
| R2 | Zautomatyzowane decyzje bez oceny człowieka (art. 22) | reguły agentów, scoring | 2 | 3 | wysoki |
| R3 | Transfer danych do dostawców LLM poza EOG | API modeli, subprocesorzy, brak SCC | 3 | 3 | wysoki |
| R4 | Halucynacje i błędne dane w odpowiedziach agentów | generacja LLM | 3 | 2 | wysoki |
| R5 | BEC i phishing z użyciem agentów komunikacyjnych | poczta, uprawnienia agentów | 2 | 3 | wysoki |
| R6 | Wyciek danych przez prompty, logi lub pamięć | prompty, pamięć, logi | 2 | 3 | wysoki |
| R7 | Syntetyczne twarze i dezinformacja | generatory obrazu i tekstu, publikacje | 2 | 3 | wysoki |
| R8 | Przetwarzanie danych rekrutacyjnych i płacowych | moduły HR i płace | 2 | 3 | wysoki |
| R9 | Retencja sprzeczna z prawem do usunięcia | backupy, logi, pamięć | 2 | 2 | średni |
| R10 | Rubber-stamping zatwierdzeń | kolejka, przycisk akceptacji | 2 | 3 | wysoki |
| R11 | Niezamierzony egress przez webhooki | konfiguracja, integracje | 2 | 2 | średni |
| R12 | Telefonia i czat bez ujawnienia, że to AI | skrypty rozmów, kanały czatu | 2 | 3 | wysoki |
| R13 | Brak niezależności podpisu i zatwierdzenia | jeden administrator | 1 | 3 | średni |
| R14 | Niedostępność lub utrata danych | zależność od dostawcy, brak kopii | 2 | 3 | wysoki |

---

## 4. Środki ograniczające ryzyko

| Ryzyko | Środek | Status | Ryzyko rezydualne |
|---|---|---|---|
| R1 Profilowanie | Redakcja PII i minimalizacja danych | wdrożone | średnie |
| R2 Art. 22 | Inbox i zasada czterech oczu (tryb draft); polityki akceptacji: `require_approval` dla kategorii dotyczących osób, audyt reguły, przegląd prawny przed `auto` | inbox wdrożony; polityki przyjęte w ADR-0025, wdrożenie wg planu | niskie (draft), do ponownej oceny po wdrożeniu `auto` |
| R3 Transfer LLM poza EOG | Bramka DPA fail-closed; SCC i TIA do wdrożenia | bramka wdrożona; SCC i TIA do wdrożenia | średnie |
| R4 Halucynacje | Zatwierdzanie przez człowieka | wdrożone | średnie |
| R5 BEC | Kontrola zmian IBAN i zatwierdzanie | wdrożone | niskie |
| R6 Wyciek | Skarbiec i crypto-shredding | wdrożone | niskie |
| R7 Syntetyczne twarze | Etykieta AI w API, UI, eksportach i metadanych obrazu (XMP w JPEG/PNG, sidecar JSON dla innych formatów; flaga `ACOS_IMAGE_AI_METADATA_ENABLED`); kontrola podobieństwa do realnych osób do wdrożenia | etykieta i metadane wdrożone; kontrola podobieństwa do wdrożenia | średnie |
| R8 Rekrutacja i płace | Decyzje wyłącznie przez człowieka; zewnętrzny drugi podpis do wdrożenia | decyzje wdrożone; drugi podpis do wdrożenia | średnie |
| R9 Retencja vs usunięcie | Retencja ustawowa z testami; rejestr odmów usunięcia (art. 17 ust. 3 lit. b RODO) z blokadą kasowania, tabela `erasure_refusals` tylko do dopisywania (flaga `ACOS_ERASURE_REGISTRY_ENABLED`) | wdrożone | niskie |
| R10 Rubber-stamping | Limit batchy 20; 5% pojedynczych | wdrożone | niskie |
| R11 Webhooki | Allowlista, HMAC i etykieta AI | wdrożone | niskie |
| R12 Telefonia i czat bez ujawnienia AI | Komunikat ujawniający AI na starcie rozmowy i sesji czatu, tekst PL konfigurowalny (flaga `ACOS_AI_DISCLOSURE_ENABLED`) | wdrożone | niskie |
| R13 Niezależność podpisu | Zewnętrzny drugi podpis | do wdrożenia | średnie |
| R14 Utrata danych | Kopie i DR; automatyczna kopia poza hostem do wdrożenia | kopie i DR wdrożone; kopia poza hostem do wdrożenia | średnie |

Ryzyko rezydualne po wdrożeniu istniejących środków jest niskie dla R2, R5, R6, R9, R10, R11 i R12 oraz średnie dla pozostałych. Największa niepewność dotyczy pozycji "do wdrożenia": SCC i TIA, kontroli podobieństwa twarzy, zewnętrznego drugiego podpisu i kopii poza hostem. Rejestr odmów usunięcia, ujawnienie AI w telefonii i czacie oraz metadane etykiety AI w obrazach są wdrożone (zadanie J, flagi domyślnie wyłączone, włączenie po decyzji właściciela). Po ich domknięciu ryzyko spadnie, ale nie zostanie wyeliminowane, dlatego konieczny jest okresowy przegląd.

---

## 5. Konsultacje

- Piotr Cenkier, administrator: odpowiada za zakres przetwarzania, akceptację ryzyk i decyzję o konsultacji z Prezesem UODO.
- Zalecany doradca ochrony danych: opiniuje DPIA i monitoruje ryzyka rezydualne (nie jest ustawowym IOD, o ile nie zostanie powołany).
- Prawnik zewnętrzny: ocenia podstawy prawne, art. 22, transfery, TIA i realizację praw osób.
- Wsparcie techniczne: informacje o dostawcach LLM, logach, szyfrowaniu i crypto-shreddingu.

Stanowiska: administrator przyjmuje DPIA do wdrożenia pod warunkiem realizacji środków; doradca rekomenduje zatwierdzenie warunkowe i przegląd po 12 miesiącach; prawnik wskaże punkty do rozstrzygnięcia przed uruchomieniem nowych funkcji (stanowiska do potwierdzenia po faktycznych konsultacjach).

## 6. Konsultacja z organem nadzorczym (art. 36)

Wymagana, gdy po wdrożeniu środków ryzyko rezydualne pozostaje wysokie. Ocena osobno dla każdego modułu, kanału i dostawcy LLM. W takim przypadku administrator przed rozpoczęciem przetwarzania kieruje do Prezesa UODO wniosek z opisem DPIA, celów, oceny ryzyka, środków i planu przeglądu. Konsultacja nie zwalnia z dalszego monitorowania.

## 7. Plan przeglądu

DPIA jest przeglądana co 12 miesięcy oraz przy zmianie istotnej: nowy dostawca lub model LLM, nowy kanał, moduł lub agent, zmiana kategorii danych, nowy cel, transfer poza EOG, incydent bezpieczeństwa, zmiana przepisów. Przegląd kończy się aktualizacją DPIA, rejestru ryzyk i ROPA (`ropa.md`).

## 8. Zatwierdzenie

| Rola | Imię i nazwisko | Stanowisko | Data | Podpis |
|---|---|---|---|---|
| Administrator | Piotr Cenkier | Właściciel ACOS | | |
| Prawnik zewnętrzny | | | | |
| Doradca ochrony danych | | | | |

Otwarte punkty do przeglądu prawnika przed zatwierdzeniem:

- treść komunikatu o ujawnieniu AI w telefonii i czacie (art. 50 AI Act; mechanizm wdrożony, tekst do akceptacji);
- drugi podpis zewnętrzny (płace, zatwierdzenia);
- transfery poza EOG i TIA;
- skuteczność crypto-shreddingu wobec art. 17 RODO;
- zakres art. 22 RODO w rekrutacji;
- podstawa prawna zdjęć syntetycznych;
- artykuły do weryfikacji w `retencja-ustawowa.md`.
