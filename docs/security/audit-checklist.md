# Checklista audytu zewnetrznego (M6-T01)

Status: do uzycia
Data: 2026-12-01

## A. Przed wyslaniem pakietu

- [ ] Wybrana firma audytorska, podpisana umowa i NDA (poza repo).
- [ ] Uzgodniony zakres (`audit-scope.md`), okno testow i kanal zgloszen krytycznych.
- [ ] Bramka na gałęzi bazowej zielona: `pnpm build`, `pnpm typecheck`, `pnpm lint`, `pnpm test:unit`, `pnpm schemas:check`, `pnpm golden:matrix:check`.
- [ ] CI: joby `gitleaks`, `adversarial-smoke`, `adversarial`, `golden-rules`, `integration` zielone.
- [ ] `bash scripts/security/collect-evidence.sh <katalog>` wykonany, `MANIFEST.sha256` zapisany, wynik bez sekretow (gitleaks na katalogu).
- [ ] Instancja testowa postawiona od zera, dane wylacznie syntetyczne, osobne klucze, certyfikaty i konta NATS.
- [ ] `restore-test.sh` i weryfikacja lancucha audytu (`verify --with-anchors`) zielone, migawka stanu wyjsciowego.
- [ ] Konektory: bank i KSeF tylko sandbox lub srodowisko testowe, `execute` wlaczone tylko tam.
- [ ] Konta audytora (4 role RBAC, klient MCP z certyfikatem) wystawione, poswiadczenia przekazane poza repo.
- [ ] Przeglad `control-map.md` i `threat-model.md` przez wlasciciela, otwarte luki opisane uczciwie.

## B. W trakcie audytu

- [ ] Dziennik zgloszen (numer, waga, status), bez PoC z danymi wrazliwymi w repo.
- [ ] Krytyczne ustalenie: kill-switch globalny lub wylaczenie wektora w ciagu godzin, powiadomienie wlasciciela.
- [ ] Monitoring instancji testowej: audyt, breakery, alerty. Czy atak zostal wykryty (to tez wynik).
- [ ] Kazde pytanie audytora o stan faktyczny odpowiadamy z kodu i testow, nie z pamieci.

## C. Remediacja (na kazde ustalenie `M6-T01-F<n>`)

- [ ] Zadanie utworzone wg `remediation-template.md`.
- [ ] Test regresyjny dopisany do `packages/testing/adversarial/audit-regression.test.ts`, uruchomiony i CZERWONY.
- [ ] Poprawka, test zielony, bramka repo zielona.
- [ ] Wiersz w `control-map.md` zaktualizowany.
- [ ] Przeglad zmiany: Qwen3.5-397B (paczka diff + ustalenie), dla krytycznych druga opinia.
- [ ] Retest przez audytora dla krytycznych i wysokich.
- [ ] Jesli ustalenie dotyczy sekretu: rotacja kluczy, wpis audytu, sprawdzenie historii gita.

## D. Zamkniecie

- [ ] Zero otwartych krytycznych i wysokich, srednie i niskie z terminem lub akceptacja ryzyka przez uzytkownika.
- [ ] Job CI `adversarial` zielony, `audit-regression.test.ts` ma jeden przypadek na ustalenie.
- [ ] Test odtwarzania i weryfikacja lancucha audytu zielone po remediacji.
- [ ] `docs/compliance/audit-2026.md` napisany (bez danych wrazliwych), zatwierdzony przez uzytkownika.
- [ ] `audit_id` gotowy do wpisania w polityce L4 (M6-T07). Surowy raport poza repo.
- [ ] Instancja testowa zniszczona, klucze i certyfikaty audytora uniewaznione.
