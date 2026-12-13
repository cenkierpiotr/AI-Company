# zus (KEDU, tryb plikowy)

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: out
Flaga: ACOS_ZUS_ENABLED (włącza tylko `1`)
Tryby: draft (jedyny; `execute` niedostępny, brak interfejsu API do wywołania)
Procesy: payroll-monthly, authority-filing
Wersja API: KEDU_5_6 (specyfikacja EWD We/Wy v2.25, link niżej)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://bip.zus.pl/documents/493361/12629824/WS_2024.12.20_M0704_E02_EWD_Specyfikacja_We_Wy_2.25.pdf/6b58d56c-9639-588a-77d8-3f37ba1915ab | 2026-12-12 | struktura KEDU, prolog, przestrzeń nazw `http://www.zus.pl/2024/KEDU_5_6`, sekcje DRA, wzorce kwot |
| https://www.zus.pl (dokumentacja KEDU, schematy) | 2026-12-12 | schemat `kedu_5_6.xsd` (nazwa pliku; pełnej walidacji XSD nie wykonano) |

## Wynik researchu (decyzja w ADR-0035)
Nie znaleziono otwartego API REST dla integratorów (odpowiednika API typu KSeF). Dostępna jest wymiana plików KEDU (import w Płatniku i PUE) oraz interfejs SOAP wymagający konta technicznego, podpisu kwalifikowanego i certyfikatu. Dlatego konektor generuje plik do ręcznego wgrania.

## Endpointy i uwierzytelnianie
Brak. Konektor nie wykonuje żadnych wywołań sieciowych i nie przechowuje sekretów.

## Limity i kody błędów
Nie dotyczy (brak HTTP; testów 429/5xx nie ma celowo). Błędy lokalne: `INVALID_PERIOD`, `INVALID_PAYLOAD`, `NOT_APPROVED`, `UNKNOWN_DRAFT`.

## Idempotencja
`draftId` = skrót z okresu i hasha pliku; plik deterministyczny (także `id_dokumentu`). `submit` z tym samym szkicem zwraca ten sam receipt z `reused: true`. Test: "dwa razy to samo = jeden plik / jedno przekazanie".

## Nieufna treść
Wejście walidowane `z.strictObject`; nieznane pola (np. PESEL) odrzucane, NIP z sumą kontrolną, wartości XML escapowane. Plik nie zawiera danych osobowych ubezpieczonych.

## Mapowanie na port ACOS
`ZusPort` bez zmian: `prepareFiling(period, payload)` buduje plik KEDU DRA (sekcje I-IV), `submit(draftId, approvedBy)` wymaga zatwierdzenia człowieka. `receiptRef` zaczyna się od `MANUAL-UPLOAD-` i NIE jest potwierdzeniem ZUS; UPO/UPP pobiera człowiek z PUE. Plik jest częściowy (sekcje V-XIII i walidacja XSD po stronie człowieka w Płatniku/PUE), niepodpisany.

## Fixture'y
`packages/connectors/zus/test/fixtures/kedu-prolog.xml`: prolog KEDU ze specyfikacji EWD v2.25 (URL wyżej, odczyt 2026-12-12).

## Uwagi dla Z1
- Brak nowych zależności npm. Manifest używa lokalnego typu `ZusConnectorManifest`; po scaleniu Z0 zamienić na import z SDK.
- compose.ts / module-flags.ts: `ACOS_ZUS_ENABLED`, klasa `ZusKeduFileConnector` (obok istniejącego `FakeZusConnector`).

## Wynik
Patrz commit na gałęzi `feat/konektory-in-out` (ścieżki `packages/connectors/zus`, `docs/connectors/zus.md`, `docs/adr/0035-zus.md`). BLOKER: brak; ograniczenie: plik KEDU częściowy, niezweryfikowany względem XSD ani w Płatniku.
