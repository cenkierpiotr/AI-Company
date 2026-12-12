# Ewaluacja maskowania PII (M1-T03)

Zestaw: `packages/testing/pii/pl-corpus.jsonl`, 300 zdań syntetycznych (generator `gen-corpus.mjs`, ziarno stałe, dane wymyślone), w tym 80 negatywów (błędna suma kontrolna, zwykłe liczby) i fleksja. Rodzaje: PESEL, NIP, REGON, IBAN PL, dowód, adres.

Wynik `PlRecognizers` (rozpoznawacze lokalne, ten sam zestaw reguł co custom recognizers sidecara), dopasowanie dokładne rodzaju i zakresu:

| Metryka | Wynik | Próg |
|---|---|---|
| Trafienia (TP) | 245 | |
| Fałszywe alarmy (FP) | 0 | |
| Pominięcia (FN) | 0 | |
| Recall | 1,000 | >= 0,95 |
| Precision | 1,000 | >= 0,90 |

Test: `packages/guardrails/test/pii-presidio.test.ts` (wymusza progi w CI). Korpus jest syntetyczny i wygenerowany pod reguły, więc wynik 1,0 potwierdza poprawność sum kontrolnych i granic, a nie odporność na dane rzeczywiste; ewaluację na realnych, zanonimizowanych próbkach powtórzyć w M1-T22.

Nie zweryfikowano na żywym sidecarze (brak Dockera w środowisku wykonawczym): obraz core z Presidio i `pl_core_news_md` oraz pomiar RAM i czasu startu (próg 30 s, ADR-0006) wymagają uruchomienia na serwerze testowym.
