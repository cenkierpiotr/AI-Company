# ADR-0026: Własny pracownik AI zaprojektowany przez agenta HR

Status: przyjęty (implementacja za flagą, domyślnie wyłączoną)
Data: 2026-12-12
Powiązane: ADR-0005 (LLM gateway), ADR-0006 (PII), ADR-0014 (e-podpis), ADR-0024 (moduły i flagi), ADR-0025 (polityki akceptacji)

## Kontekst

Biblioteka person pokrywa typowe role, ale firma bywa potrzebować funkcji, której w niej nie ma. Dotąd człowiek musiał ręcznie napisać personę albo przejść pełny wywiad SIPOC. Chcemy, by opisał rolę własnymi słowami, a agent HR przygotował kompletny projekt, który człowiek przejrzy i zatwierdzi.

## Decyzja

1. Człowiek podaje nazwę roli, stanowisko i listę obowiązków (endpoint `POST /api/v1/ai-hr/custom-roles`).
2. Agent HR, przez LLM gateway (ADR-0005), proponuje: kod roli, opis stanowiska, zakres działania (w zakresie i poza nim), minimalne uprawnienia, wymagane moduły, domyślne polityki akceptacji dla wszystkich kategorii akcji, przełożonego i metryki.
3. Wynik jest wyłącznie projektem (status `draft`). Zatwierdzić lub odrzucić może tylko administrator. Zatwierdzenie nie aktywuje agenta i niczego nie włącza, jest zgodą człowieka na treść projektu.
4. Wyjście LLM nigdy nie jest zaufane. Po walidacji schematem kod normalizuje projekt:
   - twarde podłogi dla płatności, usuwania danych, umów i podpisu, deklaracji podatkowych oraz zatrudniania zawsze mają tryb wymagający akceptacji, bez względu na propozycję modelu;
   - poziom autonomii wynosi 1, a narzędzia ograniczone są do bezpiecznej listy;
   - moduły ograniczone do rekomendowalnych flag, flagi wykonawcze (przelewy, zapis do urzędów) są odrzucane;
   - e-podpis pozostaje wyłącznie po stronie człowieka (ADR-0014);
   - każda korekta trafia na listę ostrzeżeń widoczną dla osoby zatwierdzającej.
5. Prywatność: opis roli jest skanowany pod kątem danych osobowych (ADR-0006) przed wysłaniem do modelu i odrzucany (kod 422), a wyjście modelu skanowane po powrocie. Do audytu trafiają tylko rodzaje wykrytych danych, nigdy ich treść.
6. Fallback: gdy LLM jest niedostępny, zwraca błąd, niepoprawny JSON, odrzucony schemat albo dane osobowe, powstaje deterministyczny szablon (najostrzejsze polityki, minimalne narzędzia, brak modułów), a powód jest zapisany. Flaga `AI_HR_CUSTOM_ROLE_LLM=0` wymusza szablon.
7. Flaga: `AI_HR_CUSTOM_ROLE_ENABLED` (domyślnie 0), działa tylko przy `AI_HR_ENABLED=1` (ADR-0024).
8. Audyt: `ai_hr.custom_role_drafted`, `ai_hr.custom_role_rejected_pii`, `ai_hr.custom_role_approved`, `ai_hr.custom_role_rejected`.
9. Idempotencja: to samo żądanie (odcisk sha256 treści) zwraca istniejący projekt.
10. Dane: tabela `ai_hr_custom_role_drafts` (migracja 0603), `app_rw` ma INSERT i kolumnowy UPDATE decyzji, bez DELETE.

## Konsekwencje

- Nowa rola nie może obejść polityk: podłogi są egzekwowane w kodzie, nie w prompcie.
- Zatwierdzony projekt nie jest jeszcze zatrudnieniem. Most do istniejącej ścieżki zatrudnienia (AgentHirePort) i aktywacji agenta to osobny krok.
- Skan PII korzysta z synchronicznego detektora; podpięcie asynchronicznego adaptera Presidio to usprawnienie.
- Brak interfejsu graficznego w tym kroku, jest API.
