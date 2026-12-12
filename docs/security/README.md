# Pakiet dowodowy dla audytora zewnetrznego (M6-T01)

Status: przygotowany, czeka na wybor firmy audytorskiej i termin.
Data: 2026-12-01
Zadanie: M6-T01 w (dokument roboczy, poza tym repozytorium).

Pakiet zawiera wszystko, co mozna przygotowac bez audytora. Nie zawiera sekretow, danych osobowych ani surowych raportow.

| Dokument | Zawartosc |
|---|---|
| `audit-scope.md` | architektura, zakres i poza zakresem, zasady prowadzenia testow, instancja testowa |
| `threat-model.md` | model zagrozen STRIDE z granicami zaufania (agent, core, NATS, konektory, MCP, LLM, dane) |
| `control-map.md` | mapa: zagrozenie, kontrola techniczna, plik kodu, test (dowod) |
| `audit-checklist.md` | checklista dla nas (przed audytem, w trakcie, remediacja, zamkniecie) |
| `remediation-template.md` | szablon ustalenia `M6-T01-F<n>` i procedura TDD remediacji |
| `../../scripts/security/collect-evidence.sh` | zbiera dowody z repo do katalogu poza repo |

## Jak zbudowac paczke dla audytora

```
bash scripts/security/collect-evidence.sh /tmp/acos-evidence
```

Skrypt jest tylko do odczytu repo (`ACOS_EVIDENCE_AUDIT=1` dodaje `pnpm audit`, wymaga sieci), nie czyta `.env` ani `.ai/LOCAL.md`, zapisuje `MANIFEST.sha256`. Katalog wynikowy przekazujemy audytorowi kanalem uzgodnionym poza repo.

## Zasady

- Surowy raport audytora trzymamy poza repo. W repo laduje wylacznie `docs/compliance/audit-2026.md` (bez danych wrazliwych).
- Kazde ustalenie dostaje numer `M6-T01-F<n>` i test regresyjny w `packages/testing/adversarial/audit-regression.test.ts` (najpierw czerwony, potem poprawka).
- Kryterium wyjscia: zero otwartych krytycznych i wysokich, job CI `adversarial` zielony, test odtwarzania i weryfikacja lancucha audytu zielone po remediacji.
- Przeglad remediacji: Qwen3.5-397B, wynik zatwierdza uzytkownik.
