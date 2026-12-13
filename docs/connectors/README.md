# Konektory IN/OUT: szablon dokumentacji

Każdy konektor ma plik `docs/connectors/<nazwa>.md` oraz pakiet `packages/connectors/<nazwa>` (utworzony przez `scripts/new-connector.sh`). Źródła dokumentacji dostawców: `ZRODLA.md`.

## Legenda statusów

| Status | Znaczenie |
|---|---|
| `szkielet` | Pakiet wygenerowany, brak logiki. |
| `zbudowany wg dokumentacji, niezweryfikowany na żywo` | Klient i testy kontraktowe na fixture'ach z oficjalnej dokumentacji. Brak kont testowych, nic nie wysłano do realnej usługi. |
| `zweryfikowany w sandboxie` | Przejście przez sandbox dostawcy (wymaga konta; tylko za zgodą). |
| `zweryfikowany produkcyjnie` | Użycie na żywo za akceptacją człowieka, z `decisionRef`. |

Zakaz sformułowań "przetestowany z <dostawca>", dopóki status nie jest wyższy niż `zbudowany wg dokumentacji`.

## Szablon pliku `docs/connectors/<nazwa>.md`

```markdown
# <Nazwa konektora>

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in | out | both
Flaga: ACOS_<NAZWA>_ENABLED (włącza tylko `1`)
Tryby: draft (domyślny), read, execute (assertMode + decisionRef)
Procesy: <lista z processes/>
Wersja API: <API_VERSION> (link do dokumentacji)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|

## Endpointy i uwierzytelnianie
## Limity i kody błędów (mapowanie przez mapHttpError)
## Idempotencja (klucz, test "dwa razy to samo = jeden skutek")
## Nieufna treść (taint/untrusted, ścieżka guardrails)
## Mapowanie na port ACOS
## Fixture'y (źródło, URL, data)
## Uwagi dla Z1 (zależności do instalacji, linki workspace, wpisy do compose.ts i module-flags.ts)
## Wynik (co zrobione, hash commita, BLOKER, liczba testów)
```

## Zasady wspólne

- Wszystko domyślnie wyłączone, tryb `draft`; `execute` tylko przez `assertMode` i `decisionRef`.
- Sekrety wyłącznie przez `SecretStore`, nigdy w kodzie, logach ani nagraniach.
- Każdy zapis ma klucz idempotencji; treść przychodząca jest oznaczona jako nieufna.
- Stała `API_VERSION` i link do dokumentacji w kliencie; test pilnuje nagłówka wersji.
- Bez cen, bez em-dash, bez nazw wewnętrznych produktów.
- Testy i build tylko przez `~/scripts/test-lock.sh`.

## Rejestracja i macierz (Z1)

- Rejestr manifestów: `apps/core/src/connectors/registry.ts` (ładowanie leniwe; pakiet wyłączonego konektora nie jest importowany). Flagi: `apps/core/src/module-flags.ts`, wszystkie domyślnie `0` (sekcja "Flagi konektorów IN/OUT" w `docs/operator/zmienne-srodowiskowe.md`).
- Macierz procesów: `node scripts/connectors-matrix.mjs` generuje [MACIERZ-PROCESOW.md](MACIERZ-PROCESOW.md) z manifestów; `--check` porównuje stan pliku z manifestami.
- Webhooki przychodzące: trasa `POST /api/v1/webhooks-in/<trasa>` za flagą `ACOS_WEBHOOKS_IN_ENABLED`; dedup w tabeli `inbound_webhook_dedup` (migracja 0606).
- SMS: trasy `sms-smsapi` (GET lub POST, odpowiedź `OK`) i `sms-twilio` wołają `applyDlr` na adapterze; adapter wybiera `selectAdapter` (realny tylko po decyzji).
