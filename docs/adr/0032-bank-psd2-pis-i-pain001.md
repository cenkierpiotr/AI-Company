# ADR-0032: Płatności wychodzące, PSD2 PIS i plik PAIN.001

- Status: przyjęty (bez testu na żywo)
- Data: 2026-12-12
- Powiązane: ADR-0025, plan konektorów IN/OUT (K4)

## Kontekst

`bank-draft` składał tylko szkic w pamięci, `bank-exec` miał wyłącznie atrapę. Potrzebna jest droga do realnych przelewów, ale bez automatycznego wykonywania bez człowieka.

## Decyzja

1. `bank-draft` generuje plik PAIN.001.001.03 (SEPA/ELIXIR) z walidacją IBAN (mod 97) jako artefakt do ręcznego wgrania w bankowości. Generator jest czysty i deterministyczny, nie komunikuje się z bankiem.
2. `bank-exec` dostaje klienta PSD2 PIS za `PaymentInitiationPort` z dwoma protokołami: Berlin Group NextGenPSD2 i PolishAPI v3. Wybór protokołu i agregatora/banku to decyzja użytkownika (konfiguracja), nie kodu.
3. Realne wywołanie wymaga `assertMode(execute)` z bramką, `decisionRef`, akceptacji człowieka w strefie `critical` i poza ciszą nocną. SCA realizuje klient pod `authorizationUrl`.
4. Idempotencja: klucz => `X-Request-ID` oraz mapa klucz->wynik; POST po 5xx/timeoucie nie jest powtarzany.
5. Klucze, tokeny i certyfikaty (QWAC/QSealC) tylko przez SecretStore i `RequestSigner`.

## Alternatywy

- Agregator (np. dostawca AIS/PIS) jako jedyna droga: szybciej, ale zależność od jednego podmiotu; zostaje opcją za tym samym portem.
- Tylko plik PAIN.001: bezpieczne, ale bez statusu płatności.

## Ryzyka

- Brak konta TPP i certyfikatów eIDAS, więc brak testu na żywo; ścieżki i pola mogą odbiegać u konkretnego banku.
- Stan idempotencji w pamięci procesu; trwałość zapewnia handler w core.
- PolishAPI wymaga podpisu JWS dostarczonego przez wdrożenie.
