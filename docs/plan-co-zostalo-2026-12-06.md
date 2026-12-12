# Plan: co jeszcze zostało (06.12.2026)

## Gotowe
- Fale 48-54 w main (kompletna firma w trybie draft), mapa działów, bramka zielona.
- 1000 zdjęć agentów (Flux, 500 K / 500 M, wiek 22-64), kopia na GDrive.

## Do zrobienia (kolejność)
1. Podpięcie zdjęć w systemie: `registerPhotoWebhook` w index.ts, 1000 tożsamości w `agent_identities`, wpisy `agent_photos` (ready), `ACOS_PHOTO_ASSET_DIR`, mapa agent -> zdjęcie (płeć i wiek zgodne z rolą), test w UI (miniaturki, książka adresowa, widoki przepływów).
2. Grafiki Fluxem w innych miejscach projektu (tła, ikony działów, ilustracje dokumentacji, grafiki do filmów).
3. `test:int` na serwerze testowym (jutro po 06:55, przy load poniżej 8, ok. 10-15 min install+build i 30-60 min testów), odhaczyć punkt planu fali 47.
4. Sprawdzić flaky testy `telephony-e2e-atrapy-w45` i `freeswitch-esl` na czystym main.
5. Decyzje właściciela: Go/No-Go DPIA, progi M5, granice księgowości (ADR-0023), polityka syntetycznych twarzy.
6. Filmy, rolki 9:16 i outro dopiero po zakończeniu firmy (zgodnie z decyzją 6.12).
