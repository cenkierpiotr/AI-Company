# Nadzór ludzki (AI Act art. 14), warstwa organizacyjna M2

Status: szkic do weryfikacji prawnika
Data: 2026-12-01
Podstawa: rozporządzenie (UE) 2024/1689, art. 14

## 1. Zakres i status

System nie jest systemem wysokiego ryzyka. Art. 14 stosujemy jako dobrą praktykę. Zgodnie z ADR-0025 człowiek ustawia, w których kategoriach akcji zewnętrznych akceptuje (tryby `auto`, `auto_notify`, `require_approval`), a nadzór wynika z tych ustawień, audytu każdej akcji automatycznej, limitów, kill switcha i twardych podłóg (e-podpis tylko człowiek, `data_deletion` zawsze z akceptacją, kwarantanna `untrusted`). Do czasu wdrożenia polityk (plan (dokument roboczy, poza tym repozytorium)) kod działa w trybie draft, czyli każda akcja zewnętrzna czeka na decyzję człowieka. Przed włączeniem `auto` w danej kategorii należy ocenić klasyfikację zastosowania i skutki dla art. 14 (rozumienie ograniczeń, automation bias, możliwość przerwania systemu).

## 2. Mapowanie art. 14 ust. 4 na mechanizmy M2

| Wymóg | Mechanizm M2 | Dowód |
|---|---|---|
| lit. a, rozumienie możliwości i ograniczeń | akredytacja agenta, bez niej AGENT_NOT_ACCREDITED | `tests/e2e/m2-org.test.ts` |
| lit. b, świadomość automation bias | batch tylko dla taint trusted, limit 20, 5% pozycji losowo do decyzji pojedynczej, drugi czynnik powyżej progu | test batch, test ChatOps; losowanie 5% pokrywają testy jednostkowe |
| lit. c, interpretacja wyników | zatwierdzenie wiąże się z `payload_hash` wyświetlonej treści, niezgodny hash daje CONFLICT, kod jednorazowy 10 min | test ChatOps |
| lit. d, możliwość pominięcia decyzji | brak zatwierdzenia oznacza brak akcji, BEC: kwarantanna, autoExecute=false | test BEC |
| lit. e, przerwanie systemu | wstrzymanie wątku po przekroczeniu causation_depth, kill-switch globalny | test pętli; kill-switch pokrywa test M1 |

## 3. Mechanizmy

- ChatOps: człowiek zatwierdza dokładnie to, co widzi. Powyżej progu kwoty lub w strefie critical wymagany jest WebAuthn.
- Batch inbox: reguły tworzy tylko admin, każda pozycja dostaje wpis audytu `inbox.approval.decided`, ponowne wysłanie z tym samym Idempotency-Key nie duplikuje decyzji.
- Delegacja: maksymalnie 2 ogniwa, tylko człowiek, okno czasowe, audyt.
- Handover: agent nie dziedziczy zatwierdzania, przejęcie przez agenta akceptuje admin-człowiek.
- Pętle agentów: sufit głębokości 5, wstrzymanie wątku, incydent i alert.

## 4. Ograniczenia

Skuteczność nadzoru zależy od dyscypliny operatora i konfiguracji progów. Parametry (5, 20, 10 min, 2 ogniwa) są konfiguracją, nie gwarancją. Dokument nie obejmuje warstwy modelu ani oceny zewnętrznej.

## 5. Weryfikacja

Automatycznie: `tests/e2e/m2-org.test.ts` (in-memory, bez Dockera). Na serwerze testowym: Postgres z RLS, WebAuthn z prawdziwym authenticatorem, emulacja Pixel 7 (Web Push). Wyniki testów na serwerze testowym do uzupełnienia po uruchomieniu.

## 6. Zastrzeżenie

Szkic roboczy do weryfikacji prawnika. Nie stanowi porady prawnej ani potwierdzenia zgodności z rozporządzeniem (UE) 2024/1689.
