# Zgodność z RODO, warstwa organizacyjna M2

Status: szkic do weryfikacji przez prawnika
Data: 2026-12-01
Administrator: Piotr Cenkier

## 1. Zakres

Dokument obejmuje warstwę organizacyjną M2:

- osoby i agenty oraz przypisanie do zespołów,
- delegacje (zastępstwa),
- ChatOps (zatwierdzanie kodem i drugim czynnikiem),
- batch inbox,
- handover (przekazanie spraw),
- komunikację agent-agent,
- ochronę przed BEC,
- zegar incydentów.

Zakres dotyczy danych pracowników, współpracowników i kontrahentów. Agenci nie są odrębnymi administratorami danych.

## 2. Podstawy przetwarzania

- art. 6 ust. 1 lit. b: wykonanie umowy,
- art. 6 ust. 1 lit. c: obowiązek prawny (rejestr i obsługa naruszeń),
- art. 6 ust. 1 lit. f: prawnie uzasadniony interes (bezpieczeństwo, ciągłość działania, ochrona przed nadużyciami).

Podstawę dla każdej czynności wskazuje dopisek w `ropa-draft.md`.

## 3. Minimalizacja danych

- Handover przenosi wyłącznie identyfikatory UUID: wpisów audytu, odwołań `pii_ref` i źródeł taint. Nie przenosi treści danych osobowych.
- Dziennik audytu nie zawiera danych osobowych w postaci jawnej, tylko identyfikatory techniczne, czas i wynik.
- `payload_hash` (sha256) wiąże zatwierdzenie z dokładnie wyświetloną treścią i nie pozwala jej odtworzyć.
- Numery rachunków dostawców porównujemy jako skróty SHA-256.

## 4. Prawa osób i crypto-shredding

Prawa z art. 15-21 realizujemy na podstawie skarbca. Usunięcie (art. 17) realizuje crypto-shredding, czyli zniszczenie klucza osoby. Łańcuch audytu pozostaje spójny, bo zawiera tylko skróty i odwołania. Skuteczność crypto-shreddingu jako usunięcia wymaga potwierdzenia prawnika.

## 5. Brak profilowania pracowników

- System nie udostępnia endpointów raportów ani ocen per osoba.
- Agent nie może być przełożonym człowieka (walidacja `manager_id`, kod AGENT_MANAGER_FORBIDDEN).
- Delegacje są wyłącznie człowiek-człowiek, łańcuch ma maksymalnie 2 ogniwa.
- Zadania przydzielamy według akredytacji i uprawnień, nie według cech osobistych.

## 6. Naruszenia ochrony danych (art. 33)

- Zgłoszenie do UODO w ciągu 72 godzin od wykrycia. Termin jest ustawowy (`statutory`) i nie jest pauzowany ciszą nocną. Strefa czasowa: Europe/Warsaw.
- Rejestr incydentów przechowujemy co najmniej 6 miesięcy.
- Zamknięcie incydentu anuluje powiązane timery.

## 7. Bezpieczeństwo

- Kod ChatOps jest jednorazowy i ważny 10 minut.
- Powyżej progu kwoty lub w strefie critical wymagany jest drugi czynnik (WebAuthn).
- Wiadomości podejrzane o BEC (zmiana rachunku, domena łudząco podobna) trafiają do kwarantanny z taint untrusted i wymagają człowieka. Kanał weryfikacji pochodzi z rejestru dostawcy, nie z wiadomości.
- Komunikację agent-agent ogranicza głębokość przyczynową (sufit 5) i wykrywanie pętli.

## 8. Otwarte punkty

1. Ocena skutków dla ochrony danych (art. 35) dla ChatOps i powiadomień push.
2. Umowy powierzenia z dostawcami push i hostingu.
3. Retencja subskrypcji push oraz rejestru dostawców.
4. Testy Postgres/RLS, WebAuthn i emulacji urządzenia mobilnego uruchamiane na serwerze testowym.

## 9. Zastrzeżenie

Szkic roboczy do weryfikacji prawnika. Nie stanowi porady prawnej.
