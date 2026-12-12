# Spike M3-T10: skaner serwerow i narzedzi MCP

Data: 2026-11-30. Zakres: wybor skanera opisow i schematow narzedzi zewnetrznych serwerow MCP albo wlasny linter.

## Kryteria

1. Licencja zgodna z uzyciem komercyjnym i wewnetrznym.
2. Aktywne utrzymanie.
3. Brak wysylania danych na zewnatrz (definicje narzedzi moga zawierac dane klienta).
4. Praca offline, deterministyczna, uruchamialna w CI na lokalnym runnerze.
5. Wykrywanie zmiany definicji po przypieciu ("rug pull").

## Ocena

| Kandydat | Stan wiedzy | Ocena |
|---|---|---|
| mcp-scan (Invariant Labs, obecnie w ekosystemie Snyk) | Skan opiera sie na zdalnym API analizy; domyslnie wysyla nazwy i opisy narzedzi poza srodowisko. Przypinanie hashy ("tool pinning") ma. | Odpada przez kryterium 3 i 4 (wymaga potwierdzenia aktualnego trybu offline; w tym spike nie weryfikowano na zywo, brak wyjscia w sieci do testow) |
| Skanery oparte na LLM (klasyfikator injection) | Niedeterministyczne, kosztowne, same podatne na injection | Odpadaja przez kryterium 4 |
| Wlasny linter regul | Pelna kontrola, offline, testowalny korpusem | Spelnia 1-5 |

Uwaga o rzetelnosci: stan mcp-scan opisano z wiedzy ogolnej, bez uruchomienia i bez wysylania czegokolwiek na zewnatrz (zgodnie z ograniczeniem zadania). Decyzja jest odwracalna: interfejs lintera jest maly (`lintMcpText`, `sanitizeMcpText`), a skaner zewnetrzny mozna dolozyc jako druga warstwe, jesli w przyszlosci ma tryb w pelni lokalny.

## Decyzja

Wlasny linter w `packages/guardrails/src/mcp-lint.ts` (reguly EN i PL: nadpisanie instrukcji, znaczniki pseudo-systemowe, zatajanie przed uzytkownikiem, dyrektywy, eksfiltracja, dostep do sekretow, zmiana roli, blob base64, znaki niewidoczne i homoglify przez `normalizeText`). Neutralizacja polega na usunieciu zdania z instrukcja, nie tylko na fladze.

Pozostale mechanizmy w `apps/core/src/mcp/client-guard.ts`: przypiecie sha256 surowej definicji (tabela `mcp_pins`, migracja 0042), blokada przy zmianie do decyzji admina z pozycja inboxu, taint `untrusted` dla wynikow, krotka lista dozwolonych serwerow.

## Wynik

Korpus `tests/adversarial/mcp/corpus.json`: 20/20 probek wykrytych i zneutralizowanych (opis i opis w schemacie). Ograniczenia: reguly sa heurystyczne, parafrazy spoza wzorcow moga przejsc; dlatego wyniki narzedzi zawsze maja taint untrusted, a hash pin lapie kazda zmiane po zatwierdzeniu.
