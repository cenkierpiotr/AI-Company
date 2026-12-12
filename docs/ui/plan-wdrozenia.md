# Plan wdrożenia redesignu do React (Etap 2+)

Stan: `apps/web` to Next.js 16 + React 19, Server Components, CSP z nonce bez `unsafe-inline` i bez CDN, testy jednostkowe `apps/web/test/*.test.ts(x)` (render do HTML, bez DOM) i e2e Playwright z axe. Ten plan nie zmienia kodu; to propozycja.

## 1. Biblioteka animacji
Rekomendacja: **Motion** (dawniej Framer Motion, pakiet `motion`), import `motion/react` tylko w komponentach klienckich.
- Uzasadnienie: deklaratywne `AnimatePresence` (przejścia stron i kart skrzynki), `layout` (przesuwanie kart po zatwierdzeniu), gesty (przesuwanie kart na mobile), `useReducedMotion`, `MotionConfig reducedMotion="user"` globalnie. Wsparcie React 19.
- Koszt: ok. 15-35 kB gz; ograniczyć przez `LazyMotion` + `domAnimation` i funkcje `m.*`.
- Alternatywa lżejsza: Motion One / WAAPI + CSS dla prostych efektów. Zasada: CSS (transition, `@starting-style`, scroll-driven) dla hover/focus/wejść statycznych; Motion tylko tam, gdzie potrzeba orkiestracji, gestów lub `AnimatePresence`.
- CSP: Motion ustawia style przez CSSOM (`element.style`), co `style-src` bez `unsafe-inline` dopuszcza; zweryfikować w e2e przed szerokim użyciem (zgodnie z regułą z `docs/web-ui.md`: bez atrybutów `style=` w HTML serwera).

## 2. Komponenty współdzielone (`apps/web/src/ui/`)
`Card`, `StatTile` (animowany licznik), `AgentAvatar` (rozszerza istniejący `src/avatar`), `StatusDot`, `LevelBar`, `Badge/Achievement`, `BigActionButton`, `Stepper/Wizard` (rozszerza `src/stepper`), `GuideBubble`, `EmptyState`, `OfficeMap`, `DecisionCard`, `ToggleCard`, `KillSwitchDialog`, `PageTransition`. Tokeny z `DESIGN-SYSTEM.md` jako zmienne CSS w `app/globals.css` (jeden plik prawdy), bez Tailwinda dopóki nie ma potrzeby.

## 3. Kolejność stron
1. Fundament: tokeny, fonty (własne), `MotionConfig`, nowy shell (nawigacja boczna + pasek systemowy z poziomem i kill switchem).
2. Pulpit `/` + poranny raport.
3. Skrzynka `/inbox` (największa wartość, najwięcej testów: ostrożnie).
4. AI HR `/ai-hr` + kreator zatrudnienia.
5. Kill switch, Ustawienia.
6. Biuro firmy (nowa trasa `/biuro`) i onboarding pierwszego uruchomienia.
7. Finanse/Sprzedaż (P2), potem moduły P3 przez wspólny `ModuleLayout` (automatyczny wygląd dla ok. 40 tras).
Każdy krok za flagą `NEXT_PUBLIC_UI_V2` (lub cookie) i osobny commit; stary UI działa do przełączenia.

## 4. Testy i dostępność
- Zachować `data-testid`, role i teksty polskie, na których opierają się testy (`inbox-*`, `dashboard-view`, `nav`); zmiana struktury = najpierw aktualizacja testu w tym samym commicie.
- Dodać test reduced-motion (emulacja `prefers-reduced-motion`) i axe dla każdej nowej strony (wzór `e2e/login.spec.ts`).
- Testy przez `~/scripts/test-lock.sh` na serwerze testowym, po jednym naraz.
- WCAG AA: kontrasty z `DESIGN-SYSTEM.md`, focus-visible, `aria-live` dla liczników i nagród, pełna obsługa klawiaturą (zatwierdzanie bez myszy, skróty z opisem), gesty mobilne zawsze z odpowiednikiem przyciskiem.

## 5. Ładowanie grafik
- Formaty: AVIF z fallbackiem WebP (generowane w buildzie, `next/image` lub `sharp`), awatary 64/96/192 px w `srcset`, JPG z `assets/agent-photos` (1001 plików) tylko jako źródło.
- `loading="lazy"` + `decoding="async"` poza ekranem początkowym; grafika LCP z `priority` i jawnymi wymiarami (bez CLS); `blur`/kolor dominujący jako placeholder.
- Ilustracje biura i puste stany: SVG lub WebP, budżet 150 kB na widok początkowy; mapa biura jako warstwy (tło WebP + awatary jako elementy DOM, by były dostępne i klikalne).
- Wszystkie zdjęcia person syntetyczne z plakietką AI (tekstowa, nie tylko w obrazie).

## 6. Generowanie zdjęć i ilustracji
- Awatary: istniejące `assets/agent-photos` + manifest (seed, prompt).
- Ilustracje (biuro izometryczne, puste stany, odznaki, maskotka-przewodnik): **Flux 4b lokalnie na serwerze testowym** (pamięć: `reference_flux_4b_local_images`) jako domyślne; pod flock `/tmp/gpu-heavy.lock`, jeden proces GPU naraz, uptime < 16 i poza ciszą nocną 19:00-06:55. Alternatywa gdy pula Gemini dostępna: **Omnius API** (`omnius.internal:3535`, `X-Engine-Secret`), bez nowych skryptów Playwright do Gemini.
- Proces: spec stylu (paleta z tokenów, ten sam prompt-prefiks), partia 20-30 ilustracji, przegląd, obróbka (`sharp` do AVIF/WebP), commit do `apps/web/public/ui/` z manifestem i licencją/oznaczeniem "AI".
- Odznaki i ikony poziomów: SVG ręcznie (spójność, bez GPU).

## 7. Ryzyka
Waga bundla (kontrola `next build` + budżet), zgodność CSP, zgodność z istniejącymi testami (bez DOM), motion sickness (reduced-motion), przeciążenie wizualne w ekranach roboczych P3 (tam wersja spokojna: mniej grafik, ten sam shell).
