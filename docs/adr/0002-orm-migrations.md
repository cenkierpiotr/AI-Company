# ADR-0002: Migracje i dostęp do danych (czysty SQL + postgres.js)

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

Baza zawiera rozszerzenia (`vector`, `pgcrypto`), role (`app_rw`, `audit_writer`), triggery (łańcuch audytu, zakaz agenta jako przełożonego człowieka), widoki i uprawnienia na poziomie kolumn. Testy muszą działać na prawdziwym Postgresie. Rozważone: Drizzle, Kysely, czysty SQL z `postgres.js`.

## Decyzja

- Migracje to ręcznie pisane pliki `packages/db/migrations/NNNN_*.sql`, tylko do przodu.
- Runner `packages/db/src/migrate.ts`: tabela `schema_migrations(name, checksum, applied_at)`, każda migracja w transakcji, `pg_advisory_lock(7001)`, zmiana checksumu zastosowanego pliku kończy się błędem.
- Klient: `postgres.js`. Typy zapytań piszemy ręcznie i walidujemy Zod na granicy; generator typów (kysely-codegen) odłożony do czasu, gdy ręczne typy zaczną boleć.
- Drizzle odrzucony: DSL nie wyraża triggerów, ról i uprawnień kolumnowych bez i tak ręcznego SQL, a dubluje źródło prawdy o schemacie. Kysely odłożony jako opcjonalna warstwa typów.
- Testy integracyjne: baza z kontenera Compose `postgres-test` (obraz `pgvector/pgvector:pg16`), adres w `ACOS_TEST_DATABASE_URL`, osobna baza per plik testowy (`createTestDb`). Testcontainers nie używamy (demon Docker nie jest dostępny na hoście dev, kontener stawia serwer testowy).

## Konsekwencje

- Pełna kontrola nad SQL, zero magii ORM; koszt: ręczne typy.
- Zmiana zastosowanej migracji jest niemożliwa; poprawka to nowa migracja.
- Testy `*.int.test.ts` wymagają `ACOS_TEST_DATABASE_URL`; bez niego padają jawnie.
