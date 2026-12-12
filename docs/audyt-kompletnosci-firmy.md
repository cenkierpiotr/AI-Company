> **Dokument historyczny (stan z 6.12.2026, przed falami 48-54).** Aktualny stan pokrycia opisują (dokument roboczy, poza tym repozytorium), (dokument roboczy, poza tym repozytorium), (dokument roboczy, poza tym repozytorium) i (dokument roboczy, poza tym repozytorium) oraz mapa (dokument roboczy, poza tym repozytorium). Obszary oznaczone poniżej "brak" lub "częściowo (W47)" w większości mają już moduły w `apps/core/src` (za flagami `*_ENABLED`, tryb draft); odwołanie do skryptu `bootstrap` jest nieaktualne (instalacja: `infra/install/install.sh`).

# Audyt kompletności "firmy AI": AI Company OS (6.12.2026)

Stan wg repo `ai-company-os` (tylko odczyt). Fala 47 (CRM, wsparcie, logistyka, windykacja, prawny, HR, marketing, urzędy) jest w toku: jej obszary oznaczono jako "częściowo (W47)". Fakty zebrane z: (dokument roboczy, poza tym repozytorium), `agents/**` (20 agentów), `processes/` (9 procesów), `apps/core/src/*`, `packages/connectors/*` (14 konektorów), `docs/adr` (22 ADR), (dokument roboczy, poza tym repozytorium). Szkic macierzy wygenerowano przez codiX (Qwen3-235B), po czym skorygowano ręcznie względem repo (m.in. zakupy P2P i sprzedaż nie są "brak"/"jest" w pełni).

Kluczowe fakty architektury: single-tenant, osobna instancja na firmę (ADR/spec: brak `tenant_id`, nowa firma = skrypt `bootstrap`); brak pojęcia profilu wielkości firmy; org (`apps/core/src/org`: stanowiska, karty stanowiskowe, RACI, delegacje) pozwala definiować dowolne stanowiska, ale nie ma gotowych katalogów.

## (a) Macierz pokrycia

### Oś 1. Działy i funkcje (30 obszarów)

| Obszar | Stan | Dowód w repo | Luka |
|---|---|---|---|
| Zarząd i strategia | częściowo | `apps/core/src/ai-ceo/recommendation.ts` (rekomendacje zasobów agentów, bez tematów osobowych) | brak strategii, celów, uchwał, posiedzeń zarządu, rejestru decyzji zarządczych, raportu dla zarządu |
| Finanse i księgowość | częściowo | `apps/core/src/p2p`, `config/mpp-gtu.json`, `packages/connectors/{ksef-read,bank-draft,bank-exec}`, ADR-0011/0012 | brak księgi głównej, planu kont, wyciągów bankowych w core, faktur sprzedażowych, rozrachunków, zamknięcia okresu, KSeF zapis i ERP bez kont live |
| Kontroling | brak | tylko budżet LLM `apps/core/src/llm/budget.ts` | brak budżetów, centrów kosztów, forecastu, analizy odchyleń, rentowności |
| Podatki | częściowo (W47) | `apps/core/src/authorities`, `packages/connectors/{jpk,zus,edeklaracje,vies,whitelist}` | brak kalendarza podatkowego CIT/PIT/VAT, kalkulacji, deklaracji poza szkicami JPK/ZUS/e-Deklaracja |
| Sprzedaż | częściowo (W47) | `agents/sales/*`, `processes/sales-lead.yaml`, `apps/core/src/{leadgen,crm}` | brak lejka i prognozy sprzedaży, ofert wielopozycyjnych, cenników, kontraktów ramowych, KAM |
| Marketing | częściowo (W47) | `agents/marketing/*`, `processes/marketing-campaign.yaml`, `apps/core/src/marketing` | brak planu marketingu, SEO/social/content, analityki kampanii, zarządzania marką poza `brand` |
| Obsługa klienta | częściowo (W47) | `agents/support/*`, `processes/support-ticket.yaml`, `apps/core/src/{support,channels}` | brak SLA, portalu klienta, reklamacji/zwrotów, ankiet satysfakcji |
| Zakupy | częściowo | `processes/p2p.yaml`, `apps/core/src/p2p`, `packages/connectors/po-wz-import` | brak zapotrzebowań, zamówień, przetargów/RFQ, ocen dostawców, umów zakupowych (jest tylko faktura do płatności) |
| Logistyka | częściowo (W47) | `agents/logistics/*`, `processes/logistics-fulfilment.yaml`, `packages/connectors/carrier` | brak WMS/TMS, transportu własnego, floty, importu/eksportu i cła |
| Produkcja | brak | brak | MRP, BOM, zlecenia produkcyjne, MES, harmonogramowanie, traceability |
| Jakość | brak | brak | QMS, niezgodności i CAPA, kontrola jakości, reklamacje dostawców, audyty jakości |
| R&D | brak | brak | projekty badawcze, prototypy, ulgi B+R, własność intelektualna |
| IT | częściowo | `apps/core/src/{mcp,llm,safety,chaos}`, `docs/runbooks`, `packages/connectors/sdk` | brak ITSM (incydenty, zmiany, problemy), CMDB/aktywa, helpdesk wewnętrzny, DevOps/release dla firmy-klienta |
| Bezpieczeństwo | częściowo | `apps/core/src/{safety,audit,auth,acl}`, ADR-0003/0006, `docs/security` | brak ISMS (ISO 27001), analizy ryzyka IT, BCP/DR firmy, zarządzania podatnościami i dostępami jako procesu |
| HR | częściowo (W47) | `agents/hr/*`, `processes/hr-recruitment.yaml`, `apps/core/src/{hr,ai-hr,org}` | brak płac, ewidencji czasu pracy, ocen, szkoleń, planowania zatrudnienia, offboardingu, akt osobowych |
| Prawny | częściowo (W47) | `agents/legal/*`, `processes/legal-contract.yaml`, `apps/core/src/{legal,letters,documents}` | brak rejestru umów, sporów i pełnomocnictw, KRS/rejestry, współpracy z kancelarią |
| Compliance | jest | `apps/core/src/{compliance,whistle,policy}`, `docs/compliance/*` (RODO, AI Act, ROPA, DPIA, sygnaliści) | brak compliance branżowego (AML, KNF, medyczne), monitoringu zmian przepisów |
| Zarządzanie ryzykiem | brak | brak (tylko DPIA i golden rules) | rejestr ryzyk, ocena, apetyt na ryzyko, mapa ryzyk, plany reakcji (ISO 31000) |
| Audyt wewnętrzny | częściowo | `apps/core/src/audit` (łańcuch, anchor), (dokument roboczy, poza tym repozytorium), `docs/compliance/audit-scope.md` | audyt techniczny jest, brak funkcji audytu wewnętrznego firmy: plan audytów, ustalenia, rekomendacje, follow-up, portal audytora |
| PR | brak | brak | komunikaty prasowe, monitoring mediów, komunikacja kryzysowa |
| Relacje inwestorskie | brak | brak | cap table, raporty dla inwestorów, walne zgromadzenie, due diligence |
| Nieruchomości i administracja | brak | brak | najem, biuro, wyposażenie, ubezpieczenia majątku, dokumenty rejestrowe |
| BHP | brak | brak | szkolenia BHP, wypadki, oceny ryzyka zawodowego, badania lekarskie |
| ESG i środowisko | brak | brak | emisje, odpady, raport ESG/CSRD, ISO 14001 |
| PMO | brak | brak | zob. oś 5 |
| Data i BI | częściowo | `apps/core/src/metrics` (KPI, raporty poranne i tygodniowe), `docs/reports/kpi-definitions.md`, `apps/core/src/kb` | brak hurtowni, dashboardów self-service, słownika danych, jakości danych |
| Innowacje | częściowo | `apps/core/src/procedures` (propozycje SOP i usprawnień) | brak banku pomysłów, ocen, pilotaży, portfela innowacji |
| Serwis i utrzymanie ruchu | brak | brak | zlecenia serwisowe, gwarancje, przeglądy, części zamienne |
| Handel i e-commerce | brak | brak | sklep, marketplace'y, katalog produktów, zamówienia online, zwroty |
| Usługi i projekty (rozliczanie) | brak | brak | czas pracy, stawki, rozliczenie projektów i abonamentów, fakturowanie z projektu |

Podsumowanie osi 1: jest 1, częściowo 15, brak 14.

### Oś 2. Role i stanowiska wg wielkości i branży

| Obszar | Stan | Dowód | Luka |
|---|---|---|---|
| Model stanowisk (karta, RACI, delegacje) | jest | `apps/core/src/org/{raci,job-cards,delegation,tree}.ts`, migracje `0022_roles`, `0002_org` | brak |
| Katalog stanowisk startowych per wielkość (jednoosobowa, mikro, mała, średnia, duża) | brak | brak (tylko `bootstrap` i Brand Kit) | gotowe zestawy stanowisk z kartami i RACI per profil |
| Rola właściciela jednoosobowego (wszystkie funkcje w jednej osobie, bez rozdziału obowiązków) | brak | zasada cztery oczy wymaga dwóch osób (`policy/four-eyes.ts`) | tryb "jedna osoba": zastępstwo zatwierdzającego, zatwierdzanie przez AI-doradcę z opóźnieniem, zewnętrzny drugi podpis (księgowy) |
| Role per branża: usługi, handel, produkcja, e-commerce, SaaS, budownictwo, zdrowie, finanse | brak | brak | szablony branżowe (stanowiska, procesy, compliance) |
| Role wewnętrzne w scenariuszach (zarząd, finanse, handlowiec, kierownik, IOD) | częściowo | (dokument roboczy, poza tym repozytorium) | brak głównego księgowego, kontrolera, dyrektora operacyjnego, kierownika projektu, specjalisty BHP, audytora wewnętrznego |
| Zastępstwa i urlopy decydentów | częściowo | `apps/core/src/org/delegation*.ts`, `handover` | brak powiązania z kalendarzem urlopów HR (W47) |

Podsumowanie osi 2: jest 1, częściowo 2, brak 3.

### Oś 3. Współpraca wewnętrzna i zewnętrzna

| Obszar | Stan | Dowód | Luka |
|---|---|---|---|
| Między działami (polecenia, eskalacje, droga służbowa) | jest | `apps/core/src/internal-comm`, `queues`, `process/engine.ts`, `inbox` | brak spotkań, protokołów, zadań międzydziałowych o terminach (projektowych) |
| Klienci | częściowo (W47) | `crm`, `support`, `channels`, `mail` | brak portalu klienta, ankiet, umów z klientem w cyklu życia |
| Dostawcy | częściowo | `apps/core/src/p2p` (weryfikacja kontrahenta: biała lista, VIES, GUS) | brak oceny dostawców, RFQ, umów, portalu dostawcy |
| Banki | częściowo | `packages/connectors/{bank-draft,bank-exec}`, `payments_exec` migracja | bank za portem, bez wpięcia w core; brak wyciągów, uzgodnień, kredytów, gwarancji |
| Urzędy (US, ZUS, GUS, KSeF) | częściowo (W47) | `authorities`, konektory `jpk, zus, edeklaracje, gus, ksef-*` | brak ePUAP/e-Doręczeń, korespondencji przychodzącej z urzędów, PIP, sanepid, urzędy lokalne |
| Audytorzy zewnętrzni | częściowo | `docs/compliance/audit-scope.md`, `audit` anchor | brak portalu audytora (dostęp tylko do odczytu, pakiet dowodów) |
| Kancelarie i doradcy | brak | brak | współdzielenie spraw, zlecenia, rozliczenie, pełnomocnictwa |
| Partnerzy i podwykonawcy | brak | `docs/mapa` wprost: brak aktora | rejestr, umowy, rozliczenia, portal |
| Regulatorzy | częściowo | `compliance` (UODO, AI Act, incident-clock) | brak zgłoszeń do regulatorów branżowych (KNF, URE, GIS) |
| Ubezpieczyciele | brak | brak | polisy, szkody, odnowienia |
| Inwestorzy i wspólnicy | brak | brak | raportowanie, uchwały, dywidendy |
| Media i otoczenie (PR) | brak | brak | zob. oś 1 |

Podsumowanie osi 3: jest 1, częściowo 6, brak 5.

### Oś 4. Metodyki pracy i zarządzania

| Obszar | Stan | Dowód | Luka |
|---|---|---|---|
| Agile / Scrum / Kanban / SAFe | brak | brak (kolejki działowe `queues` to nie Kanban) | backlog, sprinty, tablica, velocity, retrospektywy |
| Waterfall / PRINCE2 / PMBOK | brak | brak | WBS, harmonogram, ścieżka krytyczna, bramki, produkty |
| Lean / Six Sigma | brak | `procedures/improvement.ts` (propozycje usprawnień) | mapa strumienia wartości, DMAIC, pomiar odpadów |
| OKR / KPI / BSC | częściowo | `metrics/kpi.ts`, `docs/reports/kpi-definitions.md` | jest KPI procesowe; brak OKR i BSC, celów rocznych kaskadowanych na działy |
| ITIL / ITSM | brak | brak | incydent, problem, zmiana, wydanie, katalog usług, CMDB |
| DevOps | częściowo | `docs/runbooks/update.md`, ADR-0016, CI projektu | to jest DevOps samego ACOS, nie funkcja dla firmy |
| Zarządzanie zmianą (organizacyjne) | brak | brak | analiza wpływu, komunikacja, wdrożenie, ocena gotowości |
| ISO 31000 (ryzyko) | brak | brak | zob. oś 1 |
| ISO 9001 / 27001 / 14001 / 45001 | brak | `docs/compliance/m2-control-map.md` (mapa kontroli RODO/AI Act) jako zalążek | systemy zarządzania: polityki, cele, audyty, przegląd zarządzania, niezgodności |
| COSO / kontrola wewnętrzna | częściowo | `policy` (cztery oczy, progi), `audit`, golden rules | brak katalogu kontroli, testowania kontroli, macierzy ryzyk i kontroli |
| Zarządzanie portfelem i programami | brak | brak | priorytetyzacja, zasoby portfela, zależności |
| Zarządzanie wiedzą | częściowo | `apps/core/src/kb`, `procedures` (SOP), `handover` | brak wiki dla ludzi, cyklu przeglądu wiedzy, ekspertów, lekcji z projektów |
| Budżetowanie | brak | tylko budżet LLM i limity L4 | zob. kontroling |
| Planowanie zasobów | częściowo | `ai-ceo` (tylko zasoby agentów) | brak planu ludzi, sprzętu, mocy, kalendarza dostępności |
| Autonomia i nadzór (specyfika ACOS) | jest | `policy/autonomy.ts` (L0-L4), `four-eyes`, `inbox` | brak |

Podsumowanie osi 4: jest 1, częściowo 5, brak 9 (15 wierszy).

### Oś 5. Zarządzanie projektami

| Obszar | Stan | Dowód | Luka |
|---|---|---|---|
| Inicjacja (karta projektu, cel, sponsor) | brak | brak modułu projektów | encja projektu, business case, zatwierdzenie bramki |
| Plan i zakres (WBS) | brak | brak | struktura prac, produkty, kryteria akceptacji |
| Harmonogram | brak | `time/timers.ts` (timery procesowe, nie projektowe) | zadania, zależności, kamienie milowe, ścieżka krytyczna |
| Zasoby | brak | `ai-ceo` tylko agenci | alokacja ludzi i agentów, dostępność, obciążenie |
| Budżet projektu | brak | brak | budżet, koszty rzeczywiste, EVM |
| Ryzyka projektu | brak | brak | rejestr, właściciele, plany reakcji |
| Interesariusze i komunikacja | brak | `address-book` (kontakty) | mapa interesariuszy, plan komunikacji, raporty statusowe |
| Zmiany (change control) | brak | `policy/golden-change` dotyczy reguł systemu, nie projektów | wnioski o zmianę, analiza wpływu, decyzja komitetu |
| Jakość projektu | brak | brak | kryteria, przeglądy, testy akceptacyjne |
| Odbiór | brak | `documents` (podpis tylko człowiek) mogłoby posłużyć | protokół odbioru, akceptacja klienta, wiązanie z fakturą |
| Retrospektywy i lekcje | brak | `procedures/correction-signals.ts` (sygnały korekt agentów) | retrospektywa, rejestr lekcji, zasilanie `kb` |

Podsumowanie osi 5: jest 0, częściowo 0, brak 11.

### Oś 6. Skalowanie i konfigurowalność

| Obszar | Stan | Dowód | Luka |
|---|---|---|---|
| Profile wielkości (mikro, mała, średnia, duża) | brak | brak (jedna konfiguracja) | profil jako dane: włączone moduły, progi zatwierdzeń, zestaw stanowisk, liczba poziomów akceptacji |
| Włączanie i wyłączanie działów (feature flags działu) | częściowo | `wire<Modul>` w `apps/core/src/index.ts`, `settings`, `connector_settings` migracja | brak jednego rejestru "które działy firma ma" i ukrywania reszty w UI |
| Szablony branżowe | brak | brak | pakiet startowy per branża (usługi, handel, produkcja, e-commerce, SaaS, budownictwo, zdrowie, finanse) |
| Skalowanie techniczne | częściowo | spec: profil `workers`, `docker compose --scale`, ADR-0016 (k3s) | gotowe, brak testów dla dużej firmy wielooddziałowej |
| Wiele podmiotów (grupa, oddziały, spółki zależne) | brak | ADR: single-tenant, bez `tenant_id` | struktura grupy kapitałowej, konsolidacja, wiele NIP |
| Konfigurowalność procesów (kroki, progi) | częściowo | `processes/*.yaml`, `policy/rules`, `config/tolerances.json` | brak edytora procesów dla użytkownika, wersjonowania definicji dla firmy |
| Lokalizacja (kraj, język, prawo) | częściowo | pełna specyfika PL (KSeF, JPK, ZUS, RODO) | brak warstwy jurysdykcji dla innych krajów |

Podsumowanie osi 6: jest 0, częściowo 4, brak 3.

### Zestawienie liczbowe (81 wierszy)

| Oś | wiersze | jest | częściowo | brak |
|---|---|---|---|---|
| 1 Działy | 30 | 1 | 15 | 14 |
| 2 Role | 6 | 1 | 2 | 3 |
| 3 Współpraca | 12 | 1 | 6 | 5 |
| 4 Metodyki | 15 | 1 | 5 | 9 |
| 5 Projekty | 11 | 0 | 0 | 11 |
| 6 Skalowanie | 7 | 0 | 4 | 3 |
| Razem | 81 | 4 | 32 | 45 |

## (b) Priorytetyzowana lista luk

Zasada wspólna dla wszystkich modułów: tryb draft/sandbox, każda akcja wychodząca (przelew, podpis, urząd, mail, zamknięcie okresu) przechodzi przez intent + approval człowieka (cztery oczy przy pieniądzach), dane syntetyczne, bez cen w tekstach, migracje w osobnych zakresach, wzorzec `apps/core/src/p2p` i `processes/p2p.yaml`.

### P1: fundament, bez którego firma nie działa

| # | Moduł | Agenci | Proces | Akcje wymagające człowieka | Zależności |
|---|---|---|---|---|---|
| P1-1 | `profiles`: profile wielkości (jednoosobowa, mikro, mała, średnia, duża) i pakiety branżowe jako dane | profile-advisor (dobiera profil na podstawie wywiadu) | `company-onboarding.yaml` | wybór i zatwierdzenie profilu, zmiana progów zatwierdzeń | org, policy, settings |
| P1-2 | `projects` (PMO core): projekt, WBS, harmonogram, zasoby, budżet, ryzyka, interesariusze, zmiany, odbiór, retrospektywa | project-planner, project-status-reporter, change-analyst | `project-lifecycle.yaml` | zatwierdzenie karty projektu, baseline, change request, protokół odbioru | org, documents, kb, finance-gl |
| P1-3 | `ledger`: księga główna, plan kont, zapisy, rozrachunki, wyciągi bankowe, zamknięcie okresu | ledger-poster, bank-reconciler, period-closer | `accounting-close.yaml` | zatwierdzenie zapisów nietypowych, zamknięcie okresu, płatność | p2p, bank-*, ksef-* |
| P1-4 | `sales-invoicing`: faktury sprzedażowe, KSeF zapis, należności (spina CRM, windykację) | invoice-drafter | `order-to-cash.yaml` | wystawienie faktury, korekta, odpis | crm, ledger, ksef-write, collections |
| P1-5 | `risk`: rejestr ryzyk (ISO 31000), apetyt, mapa, plany reakcji, powiązanie z DPIA i projektami | risk-assessor, risk-monitor | `risk-review.yaml` | akceptacja ryzyka rezydualnego, zmiana apetytu | compliance, projects |
| P1-6 | `budgeting`: budżety, centra kosztów, forecast, odchylenia (kontroling) | budget-drafter, variance-analyst | `budget-cycle.yaml` | zatwierdzenie budżetu, zmiana limitów | ledger, projects |
| P1-7 | `payroll-time`: czas pracy, płace (szkic), ZUS DRA z danych, urlopy | payroll-drafter | `payroll-run.yaml` | zatwierdzenie listy płac, przelewy, zgłoszenia do ZUS | hr, authorities, ledger |
| P1-8 | `solo-mode`: tryb jednoosobowy dla four-eyes (zewnętrzny drugi podpis, opóźnione zatwierdzenie) | (brak, to polityka) | rozszerzenie `policy` | wskazanie zewnętrznego zatwierdzającego (księgowy) | profiles, policy |

### P2: brakujące funkcje biznesowe i ramy zarządzania

| # | Moduł | Agenci | Proces | Akcje wymagające człowieka | Zależności |
|---|---|---|---|---|---|
| P2-1 | `strategy-okr`: strategia, OKR/BSC, cele kaskadowane, posiedzenia i uchwały zarządu | okr-coach, board-secretary | `okr-cycle.yaml`, `board-meeting.yaml` | zatwierdzenie celów, uchwały | metrics, ai-ceo |
| P2-2 | `procurement`: zapotrzebowanie, RFQ, zamówienie, ocena dostawców, umowy zakupowe | rfq-agent, supplier-scorer | `purchase-to-order.yaml` | wybór dostawcy, zamówienie, umowa | p2p, legal |
| P2-3 | `itsm`: incydenty, problemy, zmiany, aktywa/CMDB, service desk wewnętrzny | itsm-triage, change-reviewer | `itsm-incident.yaml`, `itsm-change.yaml` | zatwierdzenie zmiany, dostęp uprzywilejowany | safety, agents |
| P2-4 | `quality-qms`: niezgodności, CAPA, audyty jakości, dokumentacja ISO 9001 | ncr-agent, capa-tracker | `ncr-capa.yaml` | zamknięcie CAPA, zatwierdzenie dokumentu | procedures, risk |
| P2-5 | `isms`: ISO 27001 (polityki, ryzyka IT, BCP/DR, podatności) | isms-assessor | `isms-review.yaml` | akceptacja deklaracji stosowania, ogłoszenie incydentu | risk, compliance, audit |
| P2-6 | `internal-audit`: plan audytów, ustalenia, rekomendacje, follow-up, portal audytora (odczyt) | audit-planner, finding-tracker | `internal-audit.yaml` | zatwierdzenie raportu, odbiór rekomendacji | audit, risk |
| P2-7 | `ecommerce`: katalog, zamówienia online, marketplace'y, zwroty | catalog-agent, order-agent | `ecom-order.yaml` | zwrot środków, zmiana cennika | sales-invoicing, logistics |
| P2-8 | `service-billing`: timesheet, stawki, rozliczenie projektów i abonamentów | billing-drafter | `time-to-bill.yaml` | wystawienie faktury, rabat | projects, sales-invoicing |
| P2-9 | `production`: BOM, MRP, zlecenia produkcyjne, traceability | mrp-planner | `production-order.yaml` | zwolnienie zlecenia, zmiana BOM | procurement, logistics, quality-qms |
| P2-10 | `bhp-esg`: BHP (szkolenia, wypadki, ryzyko zawodowe) i ESG (emisje, odpady, raport) | ohs-agent, esg-reporter | `ohs-incident.yaml`, `esg-report.yaml` | zgłoszenie wypadku do PIP, publikacja raportu | hr, risk |
| P2-11 | `agile-boards`: Scrum/Kanban nad `projects` (backlog, sprint, tablica, retrospektywa) | scrum-assistant | `sprint-cycle.yaml` | zatwierdzenie zakresu sprintu | projects |
| P2-12 | `external-portals`: portal klienta, dostawcy, audytora, kancelarii, partnera (zakres odczytu i zgłoszeń) | portal-concierge | `portal-request.yaml` | nadanie dostępu zewnętrznemu | acl, auth, address-book |
| P2-13 | `counsel-insurance`: kancelarie, doradcy, ubezpieczyciele (polisy, szkody) | policy-tracker | `claim-handling.yaml` | zgłoszenie szkody, zakup/odnowienie polisy | legal, ledger |

### P3: specjalistyczne i rozszerzenia

| # | Moduł | Agenci | Proces | Akcje wymagające człowieka | Zależności |
|---|---|---|---|---|---|
| P3-1 | `pr-comms` | pr-drafter, media-monitor | `press-release.yaml` | publikacja | brand, compliance |
| P3-2 | `investor-relations`: cap table, raporty, WZ | ir-drafter | `investor-report.yaml` | wysyłka, uchwały | strategy-okr, ledger |
| P3-3 | `facilities`: najem, biuro, wyposażenie | facility-agent | `facility-request.yaml` | podpis umowy najmu | legal, ledger |
| P3-4 | `rnd-innovation`: pipeline innowacji, projekty B+R, IP | innovation-scout | `innovation-gate.yaml` | zatwierdzenie bramki, zgłoszenie patentowe | projects, procedures |
| P3-5 | `maintenance`: serwis, utrzymanie ruchu, gwarancje | service-dispatcher | `service-order.yaml` | zlecenie zewnętrzne | itsm, logistics |
| P3-6 | `bi-warehouse`: hurtownia, dashboardy, słownik danych | bi-analyst | `data-quality.yaml` | publikacja miar | metrics |
| P3-7 | `lean-sixsigma`, `change-mgmt`: DMAIC, VSM, zarządzanie zmianą organizacyjną | lean-coach, change-planner | `dmaic.yaml`, `org-change.yaml` | zatwierdzenie zmiany | procedures, projects |
| P3-8 | `group-structure`: wiele podmiotów, konsolidacja, jurysdykcje spoza PL | consolidation-agent | `consolidation.yaml` | zamknięcie skonsolidowane | ledger, profiles |
| P3-9 | `industry-compliance`: AML/KNF, medyczne (dane zdrowotne), budowlane (dziennik budowy), HACCP | industry-checker | `industry-check.yaml` | zgłoszenia do regulatora | compliance, profiles |
| P3-10 | `iso-14001-45001-pack` | (rozszerzenie bhp-esg) | `iso-review.yaml` | certyfikacja | bhp-esg |

## (c) Propozycja fal 48+

Każda fala: osobne worktree `w<nr>/<modul>`, migracje w odrębnych zakresach (od 0186), edycja `index.ts` tylko linią `wire<Modul>` w osobnym commicie. Przed falą 48 wymagane domknięcie fali 47.

### Fala 48: konfiguracja firmy i fundament finansowy
- W48-T01 `profiles`: model profilu (dane), 4 profile plus tryb jednoosobowy
- W48-T02 `profiles`: pakiety stanowisk i RACI per profil (seed do `org`)
- W48-T03 rejestr działów (które włączone) i ukrywanie w UI web
- W48-T04 `solo-mode` w `policy` (zewnętrzny drugi podpis)
- W48-T05 `ledger`: plan kont, zapisy, rozrachunki (migracje, store, service)
- W48-T06 `ledger`: wpięcie P2P i wyciągów bankowych (bank-* w core, tryb draft)
- W48-T07 `sales-invoicing`: faktura sprzedażowa, korekta, wpięcie `ksef-write` (sandbox)
- W48-T08 zamknięcie okresu `accounting-close.yaml`, testy negatywne
- W48-T09 aktualizacja (dokument roboczy, poza tym repozytorium) i golden matrix

### Fala 49: projekty i PMO (zależy od 48)
- W49-T01 `projects`: encje projekt, WBS, kamienie milowe
- W49-T02 harmonogram i zależności (ścieżka krytyczna)
- W49-T03 zasoby (ludzie i agenci), obciążenie, kalendarz
- W49-T04 budżet projektu i koszty rzeczywiste (powiązanie z `ledger`)
- W49-T05 rejestr ryzyk projektu i interesariuszy, plan komunikacji
- W49-T06 change requests z analizą wpływu (agent change-analyst)
- W49-T07 odbiór i protokół (podpis człowieka), fakturowanie z odbioru
- W49-T08 retrospektywa i lekcje do `kb`
- W49-T09 `agile-boards` (backlog, sprint, Kanban) i `service-billing` (timesheet)

### Fala 50: ryzyko, kontroling, strategia, płace (zależy od 48, 49)
- W50-T01 `risk`: rejestr, skale, apetyt, mapa
- W50-T02 powiązanie ryzyk z DPIA, projektami i procesami
- W50-T03 `budgeting`: budżet roczny, centra kosztów, forecast, odchylenia
- W50-T04 `strategy-okr`: cele, OKR i BSC, kaskada na działy, raport zarządczy
- W50-T05 uchwały i posiedzenia zarządu (`board-meeting.yaml`)
- W50-T06 `payroll-time`: czas pracy i szkic listy płac (bez przelewów live)
- W50-T07 DRA z danych płacowych (`authorities`)
- W50-T08 COSO: katalog kontroli i testowanie kontroli (rozszerzenie `policy`/`audit`)

### Fala 51: systemy zarządzania i audyt wewnętrzny
- W51-T01 `internal-audit`: plan, ustalenia, follow-up
- W51-T02 portal audytora i kancelarii (odczyt, pakiet dowodów)
- W51-T03 `isms` (ISO 27001), BCP/DR
- W51-T04 `quality-qms`: NCR i CAPA
- W51-T05 `itsm`: incydent, zmiana, CMDB
- W51-T06 `bhp-esg`: BHP i ESG
- W51-T07 przeglądy zarządzania (ISO) i polityki jako dokumenty wersjonowane
- W51-T08 `counsel-insurance`: polisy i szkody

### Fala 52: handel, produkcja, zakupy i portale
- W52-T01 `procurement`: zapotrzebowanie, RFQ, zamówienie
- W52-T02 ocena dostawców i umowy zakupowe
- W52-T03 `ecommerce`: katalog i zamówienia, zwroty
- W52-T04 `production`: BOM, MRP, zlecenia
- W52-T05 `external-portals` (klient, dostawca, partner)
- W52-T06 `maintenance` (serwis, utrzymanie ruchu)
- W52-T07 szablony branżowe: usługi, handel, produkcja, e-commerce (seed procesów i stanowisk)

### Fala 53: reszta i konsolidacja
- W53-T01 szablony branżowe: SaaS, budownictwo, zdrowie, finanse oraz `industry-compliance`
- W53-T02 `pr-comms`, `investor-relations`, `facilities`
- W53-T03 `rnd-innovation`, `bi-warehouse`, `lean-sixsigma`, `change-mgmt`
- W53-T04 `group-structure` (wiele podmiotów, jurysdykcje)
- W53-T05 test kompletności: pełna firma syntetyczna per profil, przegląd końcowy i aktualizacja mapy działów

Uwagi: (1) materiały publiczne nie mogą przedstawiać obszarów "brak" i "częściowo" jako działających (zasada marketingowa z (dokument roboczy, poza tym repozytorium)); (2) tematy osobowe (płace, oceny) pozostają poza `ai-ceo` (PEOPLE_TOPIC) i podlegają retencji RODO; (3) koszt pracy: P1 to fale 48-50, a każdy kolejny pakiet wymaga ADR o granicach (np. czy ACOS prowadzi pełną księgowość, czy tylko szkice dla zewnętrznego biura).
