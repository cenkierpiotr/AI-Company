# Redesign UI: mapa ekranów i przepływów

Cel: interfejs w duchu gry (grafiki, awatary AI, animacje, prowadzenie za rękę). Źródła: `apps/web/app/**/page.tsx` (ok. 70 tras), `apps/web/src/nav.ts` i moduły `src/nav/*`, `docs/web-ui.md`, `docs/marketing/screens/INDEX.md` (35 zrzutów). Wzorzec wizualny: `docs/reference/wzorzec-dashboard-main.png`, (dokument roboczy, poza tym repozytorium). Rola oznacza minimalną rolę (viewer < approver < compliance < admin).

## Przepływy i ekrany

| Przepływ | Trasy | Rola | Priorytet |
|---|---|---|---|
| Wejście i onboarding | `/login`, (nowy) kreator pierwszego uruchomienia | publiczne | P1 |
| Pulpit i AI CEO | `/` (KPI, rekomendacja AI CEO, agenci, wskaźniki działów) | viewer | P1 |
| Poranny raport | sekcja pulpitu `/` (nocna praca agentów) | viewer | P1 |
| Skrzynka "Czeka na Twoje tak" | `/inbox`, `/tasks`, `/tasks/[id]/stepper` | approver | P1 |
| AI HR i zatrudnianie | `/ai-hr`, `/hr` | approver | P1 |
| Kill switch | pasek systemowy + okno potwierdzenia | approver/admin | P1 |
| Ustawienia i integracje | `/ustawienia`, `/admin/webhooks` | admin | P1 |
| Biuro firmy (nowe, warstwa gry) | (nowy) `/biuro`, `/zespoly`, `/ksiazka-adresowa(/[id])` | approver | P1 |
| Finanse i sprzedaż | `/finanse/{ksiega,budzet,zakupy,p2p,place}`, `/sprzedaz/{crm,windykacja,leadgen,faktury,marketing,rozliczenia-uslug}` | viewer/approver | P2 |
| Operacje i ludzie | `/projects`, `/pmo`, `/support`, `/logistics`, `/production`, `/maintenance`, `/facilities`, `/time`, `/agile`, `/lean-sixsigma`, `/change-mgmt`, `/internal-comm`, `/procedures`, `/knowledge-mgmt`, `/r-and-d`, `/templates`, `/industry` | approver | P3 |
| Zgodność, ryzyko, audyt | `/admin/compliance`, `/compliance/whistle`, `/zgloszenie` (publiczne), `/ai-literacy`, `/isms`, `/qms`, `/itsm`, `/bhp-esg`, `/policies`, `/risk`, `/internal-audit`, `/controls`, `/safety`, `/insurance`, `/legal`, `/authorities` | compliance/approver | P3 |
| Zarząd i strategia | `/board`, `/strategy`, `/investor-relations`, `/pr-comms`, `/group`, `/bi` | approver | P3 |
| Metryki i ekonomia | `/admin/metryki`, `/admin/ekonomia`, `/admin/eval` | compliance | P2 |
| Dokumenty i canvas | `/dokumenty(/[id])`, `/canvas(/[id])`, `/control-plane` | viewer/approver | P2 |
| Zastępstwa | `/zespoly/zastepstwa` | admin | P2 |

## Priorytety P1 (zakres Etapu 1 w Stitch)
1. Pulpit z KPI i AI CEO (poziom firmy, XP, odznaki).
2. Biuro firmy z agentami przy biurkach.
3. Poranny raport (misja dnia, seria dni).
4. Skrzynka "Czeka na Twoje tak" (kolejka kart, duże Zatwierdź/Popraw/Odrzuć).
5. AI HR: katalog person i kreator zatrudnienia krok po kroku.
6. Kill switch: okno potwierdzenia i stan WŁĄCZONY.
7. Ustawienia: przełączniki integracji z objaśnieniami.
8. Onboarding pierwszego uruchomienia (kreator, puste stany).
9. Mobile: pulpit i skrzynka decyzji (zatwierdzanie z telefonu).

## Zasady przepływów
- Człowiek = kolejka zgód. Każdy ekran ma jeden dominujący, duży przycisk następnego kroku.
- Puste stany mają ilustrację i jedno zdanie "co teraz zrobić".
- Role: viewer widzi tylko swoje menu; zablokowane odznaki i funkcje wyjaśniają, jak je odblokować.
- Brak cen i walut w UI; dane demo syntetyczne, awatary z plakietką AI.
