# ADR-0004: NATS nie jest źródłem prawdy

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

JetStream przechowuje zdarzenia i kolejki, ale kopie zapasowe, test odtwarzania (M0-T20) i prawo do usunięcia danych (ADR-0003) opierają się na jednym, spójnym stanie w Postgresie.

## Decyzja

- Źródłem prawdy jest Postgres: zdarzenia domenowe, audyt, `shred_log`, klucze i kolejka wychodząca (outbox) leżą w bazie. NATS jest transportem i buforem dostarczania.
- Zdarzenie jest "przyjęte" dopiero po zapisie w Postgresie. Publikacja do NATS następuje z outboxa, z ponawianiem i DLQ, więc utrata strumienia nie gubi faktów.
- Po odtworzeniu z kopii strumienie NATS tworzy się od nowa (`infra/nats/apply-streams.sh`), a niedostarczone zdarzenia odtwarza outbox. Kopii strumieni NATS nie robimy.
- Konsumenci są idempotentni (klucz deduplikacji), bo ponowna publikacja po odtworzeniu może powtórzyć zdarzenia.
- Do NATS nie trafiają dane osobowe w jawnej postaci (patrz ADR-0003).

## Konsekwencje

- RPO i RTO liczymy wyłącznie dla Postgresa i archiwum kluczy KEK.
- Strumień NATS można skasować bez utraty danych; kosztem jest czas ponownego dostarczenia z outboxa.
- Wymaga to realnego outboxa (M0-T12) przed uznaniem tego ADR za w pełni egzekwowany.
