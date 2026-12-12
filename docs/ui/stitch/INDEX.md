# Ekrany Stitch: projekt "AI Company OS - Gra"

Projekt Stitch: `12854645448437029961` (prywatny), link: https://stitch.google.com/projects/12854645448437029961
Design system: `assets/1965520477327739574` ("ACOS Gra", opis tokenów w `../DESIGN-SYSTEM.md`).
Pliki PNG (desktop 1280 px, mobile 390 px @2x) są w tym katalogu. Kod HTML (renderowany DOM, ok. 230 kB każdy, z wbudowanymi skryptami) leży w `html/` i jest poza gitem (`.gitignore`); jest tylko inspiracją, nie kodem do wdrożenia. Pobrane przez przeglądarkę na serwerze testowym, bo API `download_file` wymaga uwierzytelnienia, a generowanie przez MCP kończyło się timeoutem po stronie klienta (ekrany powstawały mimo to).

| Plik | ID ekranu Stitch | Opis | Priorytet |
|---|---|---|---|
| `07-pulpit-desktop.png` | `1847877a55b7413c82f189908ad1d0ef` | Pulpit "Moja firma": poziom 7 z XP, 4 kafle KPI, AI CEO z rekomendacją i przyciskami Zatwierdź/Pokaż źródła, mapa biura, odznaki 3/5, następny krok | P1 |
| `10-pulpit-desktop-wariant-b.png` | `ba5e2e2380f24aa28181cb551988aef7` | Wariant B pulpitu (kolejna generacja z tego samego promptu) | P1 |
| `04-biuro-firmy.png` | `85664a109674484da82a8a9ab43fde56` | Biuro firmy: strefy CMO/CRO/COO/CFO, gabinet AI CEO, agenci przy biurkach, panel profilu agenta, filtr działów | P1 |
| `03-poranny-raport.png` | `7405eebadd624a9a96c444e61b09d2bc` | Poranny raport jako "misja dnia": co wpadło, co wyszło, co wymaga tak, seria dni, odznaka | P1 |
| `02-skrzynka-desktop.png` | `6723d0d254d44b9dac2c5a50910c22b0` | Skrzynka "Czeka na Twoje tak": karty wg pilności, podgląd skutku, duże Zatwierdź/Popraw/Odrzuć, postęp 3 z 12 | P1 |
| `09-ai-hr.png` | `b407b54f28064b75b968a9ca61f77db1` | AI HR: siatka kart person z plakietką AI, wolne miejsca, szkic roli, kafel "Zatrudnij" | P1 |
| `12-kreator-zatrudnienia.png` | `efc41d244c184d6f8acf471053cf5d2e` | Kreator zatrudnienia, krok 2 z 4 (wybór persony), podgląd przy biurku, informacja o wymaganej zgodzie | P1 |
| `05-kill-switch.png` | `7546c3b02dcb4c55844063f6d763c1fc` | Wyłącznik awaryjny: okno z powodem i skutkami (przytrzymaj 2 s) oraz stan "WŁĄCZONY" z przyciskiem Wznów | P1 |
| `06-ustawienia.png` | `9e1f76aa3d4f498d8833c75f1c07669d` | Ustawienia i integracje: karty z przełącznikami (domyślnie wyłączone), "Bezpieczna konfiguracja 4/6", info o audycie | P1 |
| `01-onboarding.png` | `0f13ba12020a4d209884660d00b559cc` | Onboarding pierwszego uruchomienia: plan 5 kroków, ilustracja biura, przewodnik AI, "Zaczynamy" | P1 |
| `11-pulpit-mobile.png` | `dedbc2fef0bc4be19b401e2e041bdd77` | Mobilny pulpit: KPI 2x2, AI CEO, dolna nawigacja, pływający STOP | P1 |
| `08-skrzynka-mobile.png` | `19f6c759beee4c4885e123c63daa7eda` | Mobilna skrzynka: stos kart do przesuwania, duże Zatwierdź/Popraw/Odrzuć | P1 |

Razem 12 ekranów (10 desktop, w tym 1 wariant, i 2 mobile). Uwagi do dopracowania w kolejnej iteracji: dane w ekranach są przykładowe (w tym nazwy kontrahentów i maskowane kwoty, do usunięcia lub zastąpienia danymi demo); zdjęcia w ekranach to obrazy wygenerowane przez Stitch, w produkcie użyjemy `assets/agent-photos` z plakietką AI; "przytrzymaj 2 s" w kill switchu wymaga alternatywy klawiaturowej.
