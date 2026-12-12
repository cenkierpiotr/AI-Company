# Design system "ACOS Gra"

Stitch: projekt `12854645448437029961`, design system `assets/1965520477327739574`. Ciemny motyw, limonkowy akcent z wzorca (rolka 53 agentów), warstwa gry: awatary AI, biuro, poziomy, odznaki, duże akcje, prowadzenie krok po kroku.

## Kolor (ciemny, domyślny)
| Token | Wartość | Użycie |
|---|---|---|
| `--bg` | `#0B0D0A` | tło aplikacji |
| `--surface` | `#12150F` | karty |
| `--surface-2` | `#1A1E15` | karty zagnieżdżone, hover |
| `--border` | `#2A3022` | ramka 1px |
| `--text` | `#F2F5EA` | tekst główny (kontrast > 15:1) |
| `--text-dim` | `#A5AE96` | tekst pomocniczy (kontrast > 7:1) |
| `--accent` | `#C6F432` | akcje, liczby, aktywne kropki; tekst na akcencie `#0B0D0A` |
| `--accent-glow` | `rgba(198,244,50,.25)` | poświata aktywnych kart |
| `--danger` | `#FF5A4D` | kill switch, odrzucenie |
| `--warn` | `#FFC247` | wymaga uwagi |
| `--info` | `#6BC7FF` | informacje |
Zasada: limonka tylko na akcje, liczby i stan aktywny. Sam kolor nigdy nie niesie znaczenia (zawsze ikona lub tekst). Motyw jasny: osobny zestaw po zatwierdzeniu wersji ciemnej.

## Typografia
- Nagłówki: Space Grotesk 600, display 40/44, h1 32/38, h2 24/30, h3 18/24.
- Treść: Inter 400/500, 16/24 (min. 14/20 w gęstych tabelach).
- Etykiety i liczby KPI: JetBrains Mono 500, wersaliki, 11-12px z `letter-spacing: .08em`; liczby KPI 40px.
- Fonty serwowane własne (CSP bez CDN), `font-display: swap`.

## Kształt, odstępy, cienie
- Promienie: 8 (pola), 16 (karty), 24 (modale), 999 (kropki, plakietki, awatary).
- Siatka 4px; odstępy 4/8/12/16/24/32/48.
- Cienie: karta `0 1px 0 rgba(255,255,255,.04) inset, 0 8px 24px rgba(0,0,0,.35)`; aktywna `0 0 0 1px var(--accent), 0 0 24px var(--accent-glow)`.
- Przycisk główny: wysokość 56, pełna szerokość w kreatorach, limonkowe tło; cel dotyku min. 44x44.

## Elementy gry
- Poziom firmy (1-10) z paskiem XP w nagłówku; XP za: zatwierdzone pozycje, dni serii, włączone zabezpieczenia.
- Odznaki: zdobyta (limonka, ikona), zablokowana (szara, kłódka, podpowiedź jak zdobyć).
- Awatar agenta: okrągły, 40/64/96px, plakietka AI w rogu, kropka statusu (limonka aktywny, szary bezczynny, bursztyn czeka na zgodę).
- Puste stany: ilustracja + jedno zdanie + jeden przycisk.
- Przewodnik: dymek asystenta z jednym następnym krokiem na ekran.

## Ruch
| Token | Czas | Easing | Użycie |
|---|---|---|---|
| `--dur-instant` | 90 ms | `cubic-bezier(.2,0,0,1)` | hover, focus, przełącznik |
| `--dur-fast` | 160 ms | `cubic-bezier(.2,0,0,1)` | przyciski, tooltipy |
| `--dur-base` | 260 ms | `cubic-bezier(.22,1,.36,1)` | wejście kart, panele |
| `--dur-slow` | 480 ms | `cubic-bezier(.22,1,.36,1)` | przejścia stron, modale |
| `--dur-count` | 900 ms | ease-out | animowane liczniki KPI |
| spring | stiffness 260, damping 24 | | odznaki, awatary, "nagroda" |

Zasady:
1. Animuj tylko `transform` i `opacity` (bez layoutu).
2. Stagger kart 40 ms, max 8 elementów; reszta bez opóźnienia.
3. Ruch ma znaczenie (wejście, zmiana stanu, nagroda), nie dekoracja; pętle (puls kropki aktywnej, oddech awatara) max 2 jednocześnie na ekranie, zatrzymywane poza widokiem.
4. Nagrody (odznaka, poziom) max 1,2 s i można je pominąć.
5. Kill switch: bez ozdobnej animacji, natychmiastowa informacja zwrotna (90 ms).

### prefers-reduced-motion
`@media (prefers-reduced-motion: reduce)`: wyłączone pętle, parallax, spring i stagger; przejścia zastępuje zanik `opacity` 90 ms; liczniki pokazują wartość końcową; konfetti i nagrody statyczne. Dodatkowo przełącznik "Ogranicz animacje" w Ustawieniach nadpisuje systemową preferencję w obie strony.

## Dostępność (WCAG 2.1 AA)
Kontrast tekstu >= 4,5:1 (UI >= 3:1), widoczny `:focus-visible` (2px limonka + 2px odstępu), skip link, `lang="pl"`, etykiety przy polach, `aria-live="polite"` dla zmian KPI i nagród, cele dotyku >= 44px, obrazy z `alt` ("awatar AI: <imię>"), plakietka AI zawsze tekstowa.
