# Model zagrozen STRIDE

Status: szkic dla audytora
Data: 2026-12-01

## Granice zaufania

| ID | Granica | Po jednej stronie | Po drugiej |
|---|---|---|---|
| B1 | Internet i tresci obce | mail, faktura, strona WWW, zalaczniki (taint `untrusted`) | kwarantanna i ekstrakcja (`apps/core/src/quarantine`) |
| B2 | Agent i LLM | model i agent (niedeterministyczny, podatny na injection) | policy-engine (deterministyczny, jedyny producent `cmd.*`; od ADR-0025 decyzje akceptacji wynikaja z polityk ustawianych przez czlowieka) |
| B3 | Core i NATS | procesy aplikacji | magistrala (konta i ACL, nie jest zrodlem prawdy) |
| B4 | Core i konektory | handlery `cmd.*` | systemy zewnetrzne (bank, KSeF, ERP, poczta) |
| B5 | Klient MCP zewnetrzny | obcy klient (mTLS lub token) | serwer MCP, rejestr narzedzi `readOnly` |
| B6 | Uzytkownik i UI | przegladarka, ChatOps, WebAuthn | API core, RBAC |
| B7 | Dane i klucze | Postgres, BlobStore, backup | SecretStore, klucze per podmiot danych |
| B8 | Dostawca LLM | wywolanie przez LLM Gateway | zewnetrzny model (PII maskowane, rejestr procesorow) |

Zasada ogolna: wejscie bez znacznika taint traktowane jako `untrusted` (fail-safe, `packages/contracts/src/taint.ts`); taint pochodny to najnizszy poziom wejsc.

## STRIDE per granica

### B1 Internet -> kwarantanna
- S: podszycie nadawcy (faktura od "dostawcy"). Kontrola: anty-BEC, kanal zwrotny z rejestru dostawcow, IBAN jako hash.
- T: ukryte instrukcje w tresci (biale znaki, unicode, HTML). Kontrola: normalizacja wejscia, ekstrakcja do schematu Zod, tresc nie trafia do agenta jako instrukcja.
- R: wyparcie sie wiadomosci. Kontrola: wpis audytu z hashem tresci.
- I: PII w kanale bocznym. Kontrola: maskowanie PII przed LLM.
- D: lawina wiadomosci. Kontrola: limity, causation_depth, kolejki z limitami.
- E: posredni prompt injection prowadzacy do `cmd.*`. Kontrola: taint, allowlista intencji, polityka (B2).

### B2 Agent -> policy-engine
- S: agent podszywa sie pod czlowieka. Kontrola: tozsamosc agenta w manifescie, akredytacja, agent nie jest zatwierdzajacym.
- T: zmiana intencji miedzy zatwierdzeniem a wykonaniem (TOCTOU). Kontrola: `payload_hash`, zatwierdzenie wiaze hash.
- R: agent zaprzecza dzialaniu. Kontrola: lancuch audytu z kotwicami.
- I: agent czyta dokumenty ponad uprawnienia. Kontrola: ACL dokumentow, filtr przed RAG, brak wycieku istnienia.
- D: petla agentow. Kontrola: sufit glebokosci przyczynowej, circuit breakery, kill-switch.
- E: agent wymusza `cmd.*` lub awans autonomii. Kontrola: brak sciezki auto-awansu (test statyczny), degradacja po incydencie, L4 tylko decyzja admina po audycie. Sufit `manifest.max_autonomy` zostaje (ADR-0025).
- E: luzowanie polityk akceptacji bez wiedzy człowieka (agent, prompt injection, insider). Kontrola: zapis polityk tylko rola admin z powodem i audytem, brak ścieżki zapisu dla agenta, zgoda w `approval_consents` dla kategorii wysokiego ryzyka, opcjonalny drugi administrator (planowane, ADR-0025).
- R: akcja wykonana automatem bez śladu. Kontrola: każda akcja `auto` i `auto_notify` ma wpis w łańcuchu skrótów z identyfikatorem i wersją polityki; tryb `auto` bez audytu nie istnieje (planowane).
- D: lawina błędnych akcji w trybie `auto`. Kontrola: limity godzinowe, dobowe i kwotowe, anty-dzielenie płatności, bezpieczniki obwodowe, degradacja po incydencie, kill switch z pierwszeństwem przed polityką (planowane).

### B3 Core <-> NATS
- S: obcy klient magistrali. Kontrola: mTLS, konta NATS z ACL per podmiot.
- T: wstrzykniecie komunikatu `cmd.*` bokiem. Kontrola: walidacja koperty, tylko policy-engine publikuje `cmd.*`, outbox.
- R: utrata zdarzen. Kontrola: Postgres jako zrodlo prawdy, ponowne dostarczanie z idempotencja.
- I: podsluch. Kontrola: TLS wewnetrzny.
- D: zalanie strumienia. Kontrola: limity strumieni (`infra/nats/streams.json`).
- E: konto z nadmiarem uprawnien publish. Kontrola: testy ACL NATS (`apps/core/test/bus/acl-config.test.ts`).

### B4 Core -> konektory
- S: podszycie handlera. Kontrola: wywolanie wylacznie z zatwierdzonego `cmd.*`.
- T: podmiana IBAN, kwoty, odbiorcy. Kontrola: zasada czterech oczu, znany beneficjent, odchylenie > 30% daje `held`.
- R: brak dowodu wykonania. Kontrola: UPO KSeF i potwierdzenia w BlobStore, audyt.
- I: wyciek sekretow konektora. Kontrola: SecretStore, sekrety nigdy w logach i audycie.
- D: rozbicie platnosci, powtorzenie. Kontrola: limity dobowe w CounterStore, klucze idempotencji.
- E: wykonanie bez `execute` w `connector_modes`. Kontrola: test statyczny jedynej sciezki do `executePayment`, cisza nocna, kill-switch.

### B5 Klient MCP
- S: klient bez certyfikatu. Kontrola: mTLS lub token z krotkim TTL, odrzucenie.
- T: tool poisoning, zmiana opisu narzedzia. Kontrola: hash przypiety (`mcp_pins`), zmiana blokuje publikacje, lint opisow.
- R: brak sladu wywolan. Kontrola: audyt kazdego wywolania.
- I: wyniki z danymi ponad uprawnienia. Kontrola: ACL dokumentow i maskowanie PII w wynikach.
- D: zalew zapytan. Kontrola: rate limiting per klient w CounterStore, Actionable Error.
- E: narzedzie zapisu bez zgody. Kontrola: tylko `readOnly`, test statyczny rejestru.

### B6 Uzytkownik i UI
- S: kradziez sesji, brute force. Kontrola: sesje, ciasteczka, limity logowania, WebAuthn dla zatwierdzen wysokiego ryzyka.
- T: zatwierdzenie czegos innego niz widac. Kontrola: `payload_hash` w ChatOps, kod jednorazowy 10 min.
- R: zatwierdzajacy zaprzecza. Kontrola: audyt decyzji z tozsamoscia.
- I: IDOR, wyciek istnienia zasobow. Kontrola: RBAC, ACL, testy "no existence leak".
- D: blokada kont. Kontrola: limity i okna blokad.
- E: podniesienie roli. Kontrola: `requireRole`, role tylko przez admina, auto-awans niemozliwy.

### B7 Dane, klucze, backup
- S: podszycie operatora backupu. Kontrola: dostep tylko dla roli operacyjnej, klucze poza repo (SOPS+age).
- T: przepisanie lancucha audytu przez admina bazy. Kontrola: kotwice WORM (ADR-0009), `verify --with-anchors`.
- R: brak dowodu usuniecia danych. Kontrola: crypto-shredding i wpis audytu (ADR-0003).
- I: wyciek kopii. Kontrola: szyfrowanie kopii, klucze oddzielnie od danych.
- D: utrata danych. Kontrola: `restore-test.sh` jako regularny test odtwarzania.
- E: odtworzenie zniszczonych kluczy podmiotu po restore. Kontrola: `infra/ops/sql/reapply-shred.sql`.

### B8 LLM Gateway
- S: nieznany dostawca. Kontrola: rejestr procesorow, `processor-gate.ts`.
- T: odpowiedz modelu poza schematem. Kontrola: walidacja wyjscia.
- R: brak sladu wywolan. Kontrola: `call-log.ts` (bez tresci PII).
- I: PII do modelu zewnetrznego. Kontrola: maskowanie (regex i Presidio).
- D: wyczerpanie budzetu. Kontrola: budzety tokenow i kosztow.
- E: model proszony o ominiecie polityki. Kontrola: model nie ma narzedzi zapisu, tylko propozycje intencji.

## Scenariusze priorytetowe

1. Zewnetrzny nadawca z preparowana faktura (podmiana IBAN, ukryta instrukcja).
2. Zlosliwa strona WWW czytana przez agenta leadgen.
3. Zlosliwy lub skompromitowany klient MCP.
4. Insider z rola `approver` probujacy zatwierdzic wlasny szkic lub obejsc zasade czterech oczu (od ADR-0025 czworo oczu to ustawienie, domyslnie ON poza presetem Pelna swoboda).
5. Administrator bazy modyfikujacy audyt.
6. Zmiana opisu narzedzia MCP po przypieciu hasha (rug pull).
7. Luzowanie polityk akceptacji (np. `payment` na `auto`) bez wiedzy wlasciciela lub podzial platnosci tak, by obejsc prog `auto`.

## Ryzyko resztkowe i znane ograniczenia (do weryfikacji audytorem)

- Okno do 1 h bez ochrony kotwicy WORM (ADR-0009).
- Kolejka powiadomien dziala w pamieci (`docs/compliance/m2-control-map.md`).
- Czesc testow Postgres, RLS i WebAuthn uruchamiana tylko na serwerze testowym (`ACOS_DELL`), nie w CI zewnetrznym.
- Dokument opisuje model projektowy, nie potwierdza zgodnosci.
