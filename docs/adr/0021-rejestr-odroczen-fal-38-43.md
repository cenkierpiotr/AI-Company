# ADR-0021: Rejestr świadomych odroczeń (fale 38-43)

Status: przyjęty. Data: 2026-12-04. Decyzja właściciela: "sam podejmij decyzję i dokończ wszystko".

## Kontekst
Plany fal 39-43 są zamknięte. Pozostałe punkty wymagają kont, odpowiedzi zewnętrznych lub decyzji produktowej. Zamykamy je jawnie, z warunkiem wejścia, zamiast trzymać plany otwarte.

## Decyzje
| Punkt | Decyzja | Warunek wejścia |
|---|---|---|
| Brak TLS w kliencie ESL FreeSWITCH | Odroczone. ESL tylko w sieci prywatnej, z allowlistą (`ACOS_TELEPHONY_ALLOW_CIDRS`, `ACOS_TELEPHONY_PLAINTEXT_HOSTS`). | Żywy FreeSWITCH z terminacją TLS (stunnel/proxy). |
| Stały token DLR (`x-acos-dlr-token`) | Zostaje. Zmiana kontraktu na HMAC wymaga zmiany po stronie dostawcy SMS. | Dostawca obsługuje podpis DLR. |
| TOCTOU DNS bez resolvera | Zamknięte (fala 44). Domyślna ścieżka `createSafeHttpClient` rozwiązuje host przez `node:dns` (lookup all:true), waliduje każdy adres i przypina połączenie do zwalidowanego IP; literalne IP nie wymagają DNS. Atrapy `fetch` w testach muszą jawnie ustawić `unsafeSkipDnsPin: true`. | Brak. |
| HWM vs `restrictToPermanentStorageHwmDate` | Wyjaśnione w ADR-0022: kod `ksef-read/src/export.ts` wysyła pole domyślnie (`restrictToHwm ?? true`). Otwarte tylko potwierdzenie odpowiedzi MF na żywo. | Konto KSeF i odpowiedź MF. |
| Kwarantanna złego rekordu ERP | Domyślnie: zły rekord blokuje import i jest raportowany (bezpieczniejsze księgowo). | Decyzja produktowa po dogfoodingu. |
| Weryfikacja na żywo (KSeF, wFirma, Jasmin, ERP, inFakt, FreeSWITCH) | Poza zakresem bez kont testowych. | Konta w `.ai/LOCAL.md`. |
| Dogfooding M5 (14 dni), Go/No-Go (>=200 pozycji), DPIA, audyt zewnętrzny | Wymagają czasu i człowieka. | Właściciel. |

## Konsekwencje
- Przegląd rejestru po uzyskaniu kont lub najpóźniej przy Go/No-Go.
- Brak ukrytego długu: każdy punkt ma warunek wejścia.
