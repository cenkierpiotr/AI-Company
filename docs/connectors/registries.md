# Rejestry: KRS, CEIDG, e-Doręczenia

Status: zbudowany wg dokumentacji, niezweryfikowany na żywo
Kierunek: both (KRS, CEIDG, skrzynka e-Doręczeń: in; wysyłka e-Doręczeń: out)
Flaga: ACOS_REGISTRIES_ENABLED (włącza tylko `1`)
Tryby: read (IN), draft (domyślny OUT), execute (assertMode + decisionRef)
Procesy: company-profile
Wersja API: KRS OdpisAktualny, CEIDG v3, e-Doręczenia niepotwierdzona (szkielet)

## Źródła
| URL | Data odczytu | Co z niego wzięto |
|---|---|---|
| https://api-krs.ms.gov.pl/api/krs/OdpisAktualny/0000019193?rejestr=P&format=json | 2026-12-12 | Fixture odpisu aktualnego (otwarte dane, przycięty do dział 1), ścieżka i parametry |
| https://dane.biznes.gov.pl | 2026-12-12 | Nazwa API (Hurtownia Danych CEIDG v3), ścieżka `/api/ceidg/v3/firma?nip=`. Strona dokumentacji w dniu odczytu pokazywała przerwę serwisową, więc struktura odpowiedzi i limity NIE zostały potwierdzone w źródle |
| https://www.gov.pl/web/e-doreczenia | 2026-12-12 | Brak publicznie dostępnej specyfikacji REST dla podmiotów; kształt API e-Doręczeń to założenie robocze |

## Endpointy i uwierzytelnianie
- KRS: `GET /api/krs/OdpisAktualny/{10 cyfr}?rejestr=P&format=json`, bez uwierzytelniania.
- CEIDG: `GET /api/ceidg/v3/firma?nip=`, `Authorization: Bearer <token>` z `SecretStore` (klucz `ceidg.token`); brak tokenu = UNAUTHENTICATED bez zapytania. 204 = brak firmy.
- e-Doręczenia: założony wzorzec `/{adres}/messages`, `/{adres}/drafts/{klucz}` (PUT), `/{adres}/drafts/send` (POST), Bearer z `TokenProvider`. Do potwierdzenia po uzyskaniu dostępu integracyjnego i umowy.

## Limity i kody błędów
`mapHttpError`: 400/422 VALIDATION_FAILED, 401 UNAUTHENTICATED, 403 FORBIDDEN, 404 NOT_FOUND, 429 RATE_LIMITED (z `retry_after_ms` z `Retry-After`), 5xx UNAVAILABLE. Odczyty (GET, PUT szkicu) ponawiane max 3 razy tylko przy 5xx i błędach transportu; 429 nie jest ponawiane. Konkretne limity CEIDG niepotwierdzone.

## Idempotencja
Wysyłka e-Doręczeń: klucz idempotencji = identyfikator szkicu; ten sam klucz dwa razy = jeden POST send (cache wyniku). POST wysyłki nigdy nie jest ponawiany automatycznie.

## Nieufna treść
Wiadomości z e-Doręczeń mają `taint: 'untrusted'`; `wrapUntrusted` owija je znacznikiem `<untrusted source="e-doreczenia">` dla guardrails. Polling tylko w oknie dziennym (`isWithinPollingWindow`).

## Mapowanie na port ACOS
`RegistryLookup { krs(nr); ceidg(nip) }` (wspólny profil `RegistryProfile`, do wykorzystania w `onboarding`/`company-profile`) oraz `EDoreczeniaPort { poll; send }`. Podpięcie do `company-profile` zostaje do Z1.

## Fixture'y
`test/fixtures/krs-odpis-aktualny.json` (KRS, 2026-12-12). Odpowiedzi CEIDG i e-Doręczeń są syntetyczne wg założonej struktury.

## Uwagi dla Z1
Zależności: tylko `zod`, `@acos/connector-sdk`, `@acos/contracts` (workspace). Wpisy do compose.ts i module-flags.ts (`ACOS_REGISTRIES_ENABLED`) oraz podpięcie do `company-profile`. Wymagane `FetchHttpTransport` z bazą `https://api-krs.ms.gov.pl` i `https://dane.biznes.gov.pl`.

## Wynik
Zbudowane S1-S6; patrz hash commita w logu gita (gałąź feat/konektory-in-out). BLOKER dla produkcji: brak potwierdzonej specyfikacji CEIDG (limity, pola) i e-Doręczeń (API wymaga umowy).
