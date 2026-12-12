# ADR-0006: Presidio jako sidecar w kontenerze core

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

Maskowanie PII przed wysłaniem do LLM nie może zależeć od Ollamy, która w ciszy nocnej (19:00-06:55) jest wyłączona. Regex z M0-T18 pokrywa PESEL, NIP, IBAN, e-mail i telefon, ale nie REGON, dowodu, adresu ani osób.

## Decyzja

- Presidio (`presidio-analyzer`, spaCy `pl_core_news_md`) działa jako proces pomocniczy Pythona na CPU, wewnątrz kontenera `core`, pod `infra/presidio/supervisor.sh`. Nie powstaje piąty kontener.
- HTTP wyłącznie na `127.0.0.1:5002` (`POST /analyze`, `GET /healthz`). Rozpoznawacze PL (PESEL, NIP, REGON, dowód) z walidacją sum kontrolnych są własnymi recognizerami; IBAN i adres obsługuje adapter lokalny.
- Adapter `packages/guardrails/src/pii-presidio.ts` implementuje `PiiDetector`. Regex i rozpoznawacze lokalne są zawsze fallbackiem: awaria sidecara nie blokuje maskowania.
- Maskowanie odwracalne: wartość trafia do `pii_vault`, w tekście zostaje token `[[PII:rodzaj:n]]`, mapa token do referencji nie zawiera wartości jawnych.

## Rewizja

Osobny kontener tylko wtedy, gdy RAM procesu przekroczy `mem_limit` core albo start sidecara potrwa dłużej niż 30 s.

## Konsekwencje

- Obraz core rośnie o Pythona i model spaCy (pomiar `mem_limit` na serwerze testowym przy M1-T22).
- Brak zależności od GPU i Ollamy, więc maskowanie działa w nocy.
