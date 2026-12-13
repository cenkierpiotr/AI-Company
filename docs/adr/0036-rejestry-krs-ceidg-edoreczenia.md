# ADR-0036: Rejestry KRS, CEIDG i e-Doręczenia

- Status: przyjęty (niezweryfikowany na żywo)
- Data: 2026-12-12
- Powiązane: K8, ADR-0013

## Kontekst

Proces `company-profile` potrzebuje danych z rejestrów publicznych, a skrzynka e-Doręczeń jest prawnie istotnym kanałem urzędowym.

## Decyzja

1. Pakiet `packages/connectors/registries` za flagą `ACOS_REGISTRIES_ENABLED` (domyślnie wyłączona).
2. KRS (otwarte API, odpis aktualny) i CEIDG (v3, token w `SecretStore`) jako konektory IN, tryb read, ze wspólnym profilem `RegistryProfile`.
3. e-Doręczenia jako osobny `EDoreczeniaPort`: odbiór (IN, nieufna treść, okno dzienne) i wysyłka (OUT, domyślnie draft, `execute` wyłącznie z bramką i `decisionRef`, klucz idempotencji, bez automatycznych ponowień POST).
4. Kształt API e-Doręczeń jest założeniem roboczym do czasu dostępu integracyjnego.

## Konsekwencje

- Brak testu na żywo; odpowiedzi walidowane schematem zod, niezgodność = UNAVAILABLE.
- Wysyłka urzędowa zawsze wymaga ludzkiej akceptacji.

## Odrzucone alternatywy

- Scraping stron rejestrów: kruche i niezgodne z regulaminami.
- Automatyczna wysyłka bez akceptacji: ryzyko prawne.
