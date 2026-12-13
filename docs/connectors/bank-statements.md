# Wyciągi bankowe (bank-statements)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: in
Flaga: ACOS_BANK_STATEMENTS_ENABLED (włącza tylko `1`)
Tryby: read
Procesy: order-to-cash, collections, accounting-close
Wersja API: MT940 (SWIFT FIN) / camt.053.001.02-08 (ISO 20022) / Elixir-0 (`API_VERSION` w `src/manifest.ts`)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://www.iso20022.org/iso-20022-message-definitions | 2026-12-12 | struktura BkToCstmrStmt/Stmt/Bal/Ntry/NtryDtls/TxDtls, kody sald OPBD/CLBD, CdtDbtInd, RvslInd |
| https://www2.swift.com/knowledgecentre/ (MT 940 Customer Statement Message) | 2026-12-12 | pola :20: :25: :60F: :61: :86: :62F:, kody C/D/RC/RD |
| https://www.kir.pl/ (format Elixir-0) | 2026-12-12 | układ pól rozdzielonych przecinkami (typ, data, kwota w groszach, rachunki, nazwy, tytuł) |
| https://docs.api.jpmorgan.com/ oraz https://www.berlin-group.org/nextgenpsd2-downloads | 2026-12-12 | tylko do zakresu portu AIS (NextGenPSD2, PolishAPI), bez implementacji |

Uwaga rzetelności: dokumentacja SWIFT i KIR jest w części dostępna tylko dla klientów; układ pól potwierdzono z publicznie dostępnych opisów i bankowych instrukcji. Fixture'y w `test/fixtures` są zmyślone (testowe IBAN) wg tej struktury, nie pochodzą z realnego banku.

## Uwierzytelnianie, endpointy, limity
Brak: konektor czyta pliki przekazane z zewnątrz (upload, skrzynka przez K1). Brak sekretów, brak sieci. AIS (opcjonalny) to tylko interfejs `AisPort`; implementacja zależy od wyboru agregatora (ADR 0031).

## Mapowanie na port ACOS
`BankStatementsPort.importStatement(content, open?)` zwraca `{ statement, fresh, duplicates, proposals }`. Format wykrywa `detectFormat`. Elixir-0 wymaga `elixir.ownAccount`.

## Błędy
Adnotacja: brak HTTP, test 429 nie dotyczy.
Niepoprawny plik: `StatementParseError` (z numerem linii, gdy znany). Nie ma kodów HTTP, 429 ani retry.

## Idempotencja
`dedupKey` pozycji + `SeenStore` (w produkcji tabela w Postgresie, tu `MemorySeenStore`). Dwa razy ten sam plik = zero nowych pozycji.

## Bezpieczeństwo
`taint: 'untrusted'` na wyciągu. Dopasowanie nigdy nie księguje (`autoPost: false`).

## Uwagi dla Z1
- Import SDK jest względny (`../../sdk/src/index.js`); po instalacji workspace można zamienić na `@acos/connector-sdk`.
- Rejestracja w `compose.ts` i `module-flags.ts` oraz trwały `SeenStore` (tabela) to zadanie Z1.

## Wynik
Parsery MT940, CAMT.053, Elixir-0, dopasowanie, dedup, port AIS z atrapą, manifest, ADR 0031. Testy kontraktowe: `packages/connectors/bank-statements/test/bank-statements.contract.test.ts`.

## Status
Zbudowany wg dokumentacji, niezweryfikowany na żywo. Testy kontraktowe: 21/21 PASS.
