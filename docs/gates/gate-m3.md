# Stan bramek startowych M3 (G1-G5)

Data: 2026-11-30. Źródło warunków: sekcja "Bramki startowe" planu (dokument roboczy, poza tym repozytorium).

| Bramka | Warunek | Stan na dziś | Dowód / jak sprawdzić | Skutek braku | Kolejny krok |
|---|---|---|---|---|---|
| G1 Go/No-Go M2 | Plik `docs/reports/m2-go.md` z podpisem decyzji użytkownika | NIESPEŁNIONA. Plik nie istnieje. Raport do decyzji: `docs/reports/m2-report.md` | Obecność i treść `docs/reports/m2-go.md` | Brak startu M3-T02 i dalszych. M3-T01 i M3-T04 mogą ruszyć po M1-T16 (zmergowane w main) | Użytkownik decyduje na podstawie raportu i zapisuje `m2-go.md` |
| G2 Umowy powierzenia i transfer | Umowy powierzenia (art. 28) z codiX i Gemini oraz ocena transferu (art. 44 i nast.); wpisy w tabeli `processors` (migracja `0016_compliance.sql`, kolumny `dpa_signed_at`, `transfer_basis`) | NIESPEŁNIONA w repo. Brak seedu i wpisów (rola `app_rw` ma tylko SELECT, wpisy tworzy się administracyjnie). Realny stan bazy na serwerze testowym niezweryfikowany | `SELECT name, dpa_signed_at, transfer_basis FROM processors WHERE name IN ('codix','gemini')` ma zwrócić 2 wiersze bez NULL | Zakaz wysyłania promptów z danymi osobowymi. M3-T02 działa w trybie fail closed (`COMPLIANCE_PROCESSOR_MISSING`), M3-T14 zablokowane. Mechanizm M1-T01 (`processor-gate`) już blokuje | Czynność administracyjna: podpisanie umów i wpisy dla obu dostawców |
| G3 ROPA i rejestr systemów AI dla P2P | Wpis `ropa_entries` i `ai_systems_register` dla agentów P2P | CZĘŚCIOWO. Istnieją szkice `ropa-draft.md` (czynności 1-9 oraz 10-14 dla P2P) i `intended-purpose.md` (sekcja 9 P2P), do weryfikacji prawnika. Wpisów w bazie nie ma | Przegląd dokumentów; docelowo wpisy przez API compliance. Walidacja przy rejestracji agenta (M1-T13) | Agent AP nie zarejestruje się | Weryfikacja prawnika, następnie wpisy w bazie |
| G4 Dostęp do KSeF | Środowisko testowe, a przed M3-T14 produkcyjne: NIP testowy i token lub certyfikat; dla produkcji token wyłącznie z uprawnieniem odczytu faktur | OCZEKUJE na użytkownika (decyzja i akcja użytkownika) | Ręcznie przez użytkownika; sekret w `SecretStore` (SOPS+age), nigdy w repo | M3-T01 bez realnego testu, plan awaryjny XML | Użytkownik dostarcza dane dostępowe testowe |
| G5 Wybór ERP | Użytkownik wskazuje system, z którego pochodzą PO i przyjęcia | OCZEKUJE na użytkownika (decyzja) | Zapis w `docs/adr/0012-first-erp.md` (plik nie istnieje) | M3-T04: część ERP wstrzymana, część plikowa idzie dalej | Użytkownik wybiera ERP, powstaje ADR-0012 |

## Wniosek

Żadna bramka nie jest w pełni spełniona. G1, G4 i G5 wymagają decyzji użytkownika, G2 czynności administracyjnej, G3 weryfikacji prawnika i wpisów w bazie.

## Zasada aktualizacji

Dokument aktualizujemy przy każdej zmianie stanu bramki, wpisując stan wyłącznie na podstawie dowodu z kolumny "Dowód / jak sprawdzić".
