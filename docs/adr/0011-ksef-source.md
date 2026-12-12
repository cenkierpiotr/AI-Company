# ADR-0011: Źródło faktur KSeF (port + dwa adaptery)

Status: częściowo przyjęty, oczekuje zatwierdzenia użytkownika. Ponowna ocena: po spełnieniu bramki G4 albo najpóźniej przed M3-T08.

## Kontekst
Dostęp do KSeF (G4) nie jest dostępny, a kształt API MF nie został zweryfikowany (patrz `docs/spikes/ksef-2.md`).

## Decyzja
Port `InvoiceSource` (`list`, `fetchXml`) z dwoma adapterami:
1. `ksef-xml-file`: źródło z plików XML FA(3), działa bez sieci i bez dostępu do KSeF.
2. `ksef-api`: klient HTTP przez `HttpTransport` (nagrywanie/odtwarzanie), tylko odczyt.
Parser FA(3) jest wspólny. Błędy mapowane na istniejący katalog Actionable Error. Ustawienia konektora w tabeli `connector_settings` (migracja 0040), domyślnie tryb tylko do odczytu; `execute` zablokowany bramką.

## Konsekwencje
- Produkt można rozwijać (T02+) na plikach XML bez czekania na G4.
- Nagrania są syntetyczne do czasu realnego nagrania; testy kontraktowe nie dowodzą zgodności z MF.
- Przełączenie na `ksef-api` wymaga spełnienia kryteriów a-f ze spike'a.
