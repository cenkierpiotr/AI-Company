# ADR 0031: Wyciągi bankowe (MT940, CAMT.053, Elixir-0) i opcjonalny AIS

Status: przyjęty (konektor zbudowany wg dokumentacji, niezweryfikowany na żywo)

## Decyzja
- Konektor `bank-statements` jest kierunku `in`, tryb `read`, flaga `ACOS_BANK_STATEMENTS_ENABLED`. Przetwarza pliki wyciągów lokalnie, bez ruchu sieciowego.
- Obsługiwane formaty: MT940 (warianty pola :86: z `?NN` oraz `/KLUCZ/`), CAMT.053 (ISO 20022, wersje .001.02 do .001.08, elementy wspólne), Elixir-0.
- Kwoty jako `bigint` w jednostkach minor, bez liczb zmiennoprzecinkowych.
- Dopasowanie płatności do należności (`matchEntries`) zwraca wyłącznie propozycje (`autoPost: false`); księgowanie wymaga akceptacji człowieka.
- Idempotencja: `dedupKey` każdej pozycji (hash konta, dat, kwoty, referencji, tytułu, z licznikiem dla identycznych pozycji); ponowny import tego samego pliku nie tworzy duplikatów.
- Treść wyciągu (tytuły, nazwy) jest oznaczona `taint: 'untrusted'` i nie trafia do promptu bez guardrails.
- PSD2 AIS (Berlin Group NextGenPSD2, PolishAPI) tylko jako port `AisPort` z atrapą. Wybór agregatora/TPP zostaje decyzją użytkownika.

## Alternatywy
- Tylko AIS: wymaga licencji TPP lub agregatora i zgód klienta; pliki wyciągów działają od razu z każdym bankiem.
- Biblioteki zewnętrzne do MT940/CAMT: odrzucone (zależności, brak kontroli nad kwotami bigint).

## Ryzyka
- Banki odstępują od specyfikacji (warianty :86:, pola własne); parsery są zachowawcze i rzucają `StatementParseError` zamiast zgadywać.
- Elixir-0 nie ma sald, kierunek ustalany po rachunku własnym.
- Brak testu na żywo: fixture'y zmyślone wg struktury specyfikacji, nie pliki z realnego banku.
