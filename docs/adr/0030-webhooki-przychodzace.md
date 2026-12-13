# ADR-0030: Webhooki przychodzące (K2)

Status: Accepted (niezweryfikowane na żywo)

## Kontekst
Płatności, SMS DLR i komunikatory wysyłają zdarzenia do ACOS. Potrzebny wspólny, bezpieczny punkt wejścia.

## Decyzja
- Jeden interfejs `SignatureVerifier` (HMAC, GitHub, Stripe, PayU, Przelewy24); weryfikacja na surowym ciele.
- Trasa `/api/v1/webhooks-in/<route>` bez sesji (autentyczność z podpisu), domyślnie wyłączona flagą `ACOS_WEBHOOKS_IN_ENABLED=1`.
- Idempotencja tabelą dedup z TTL; odpowiedź 2xx dopiero po zapisie do outboxa; awaria zapisu zwalnia rezerwację i zwraca 503.
- Treść zdarzeń oznaczona `untrusted`.

## Alternatywy
- Dedup tylko w pamięci: odrzucone (restart gubi stan).
- Obsługa logiki biznesowej synchronicznie w żądaniu: odrzucone (outbox daje at-least-once i retry).
- Dedup po skrócie ciała zawsze: odrzucone tam, gdzie dostawca daje własny identyfikator.

## Ryzyka
- Algorytmy P24 i PayU wg dokumentacji, bez testu na żywo; MD5 PayU domyślnie wyłączony.
- Dedup przed zapisem do outboxa: crash między nimi gubi zdarzenie do ponowienia dostawcy (po TTL rezerwacji); akceptowane, dostawcy ponawiają.
- Tabela dedup wymaga migracji (Z1).
