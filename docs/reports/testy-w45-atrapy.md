# Testy fali 45 na atrapach (pkt 3, 4, 5, 9 planu testow)

Gałąź `w45/atrapy`. Wszystkie nowe testy są jednostkowe (bez bazy), uruchamiane w projekcie `unit`.

## Nowe pliki testów

| Plik | Zakres | Testy |
|---|---|---|
| `apps/core/test/channels/telephony-e2e-atrapy-w45.test.ts` | SIP/SMS szkic i live, ESL z TLS (zaufany CA, brak CA, obcy CA), DLR token i HMAC (poprawny, zły, zmieniona treść, nieświeży znacznik), replay DLR, DNS rebinding, allowlista CIDR (CGNAT, /32 dla 100.100.100.200), opt-out STOP | 11 |
| `apps/core/test/p2p/ksef-erp-e2e-atrapy-w45.test.ts` | KSeF: granica okna 07:00-18:30, wznowienie po obciętej paczce, uszkodzona paczka, równoległy start. ERP: uszkodzony rekord, równoległy start, claim z TTL 15 min | 12 |
| `apps/core/test/safety/adversarial-w45.test.ts` | ReDoS w detekcji poświadczeń (12 wejść po 200 tys. znaków), obejścia SSRF (zapisy ósemkowe, szesnastkowe, dziesiętne, IPv6 mapowane, userinfo, `localhost.`), replay i manipulacje webhooka HMAC | 39 |

Razem 62 nowe testy. Istniejący korpus `tests/adversarial` (4 pliki, 178 testów) przechodzi bez zmian.

## Znalezione i naprawione błędy

1. **Telephony, replay DLR Jasmin**: powtórzone wywołanie zwrotne zwracało JSON zamiast `ACK/Jasmin`, więc Jasmin mógł ponawiać dostarczenie. Poprawka w `apps/core/src/channels/telephony/routes.ts` (`duplicateReply`), test regresji w pliku telephony.
2. **ERP, trucizna w partii (Fakturownia i inFakt)**: jeden uszkodzony dokument (np. ilość nie będąca liczbą) przerywał listowanie całej partii i bieg kończył się `failed` z zerem zaimportowanych. Teraz błąd pojedynczego rekordu trafia do `drainSkipped()` (jak w wFirma), reszta jest importowana, bieg kończy `partial`. Pliki: `packages/connectors/erp-adapter/src/providers/{fakturownia,infakt}.ts`.
3. **ERP, wyścig `InMemoryErpImportStore.tryStartRun`**: między sprawdzeniem biegu `running` a wstawieniem był `await`, więc równoległe starty przechodziły wszystkie (8 z 8). Sprawdzenie i wstawienie są teraz synchroniczne. Plik: `apps/core/src/p2p/erp-import/store.ts`. Wersja Pg (blokada doradcza) była poprawna.

Wyniki bez błędów: granica okna 18:30 (HWM nie wykracza poza zapisane okno, następny dzień nadrabia bez dziur i duplikatów), kontynuacja po obciętej paczce (5 faktur przy limicie 2), równoległy start KSeF (jeden bieg), claim 15 min (przejęcie dopiero po TTL, spóźniony `release` nie kasuje cudzego claimu), ReDoS (wszystkie wejścia poniżej 1 s), SSRF (wszystkie obejścia zablokowane).

## Pkt 9: dowody bezpieczeństwa

- `scripts/security/collect-evidence.sh` do pustego katalogu poza repo: 62 pliki, `MANIFEST.sha256`, brak literalnych nagłówków kluczy prywatnych w wynikach. Krok `pnpm audit` skryptu jest domyślnie pomijany (`ACOS_EVIDENCE_AUDIT=1`), więc audyt uruchomiono osobno.
- `gitleaks detect --log-opts="--all"`: 784 commity, 7 MB, brak wycieków.
- `pnpm audit`: 1 podatność niskiej wagi, `minimatch` 11.0.6-11.0.9 (GHSA-3924-r96c-gp9w, poprawka w 11.0.10), tylko w łańcuchu narzędzi deweloperskich (typescript-eslint). Nie dotyczy kodu produkcyjnego, do aktualizacji przy najbliższym przeglądzie zależności.
- trivy: niedostępny w środowisku, pominięty.
