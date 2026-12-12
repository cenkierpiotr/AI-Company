# Zakres audytu zewnetrznego i pentestu agentowego

Status: wersja dla audytora (szkic do uzgodnienia)
Data: 2026-12-01

## 1. Cel

Niezalezna ocena bezpieczenstwa przed wlaczeniem trybu `execute` w finansach (M6-T02, M6-T03) i przed poziomem autonomii L4 (M6-T07).

## 2. Architektura w skrocie

- Monorepo pnpm, TypeScript. Single-tenant, jedna instancja na firme, Docker Compose.
- `apps/core`: bramka polityki (policy-engine), maszyna procesow, audyt, kolejki, UI, API. Jedyny producent komend `cmd.*` to policy-engine.
- `apps/agent-worker`: agenci wykonujacy kroki, bez bezposredniego dostepu do konektorow zapisu.
- `apps/mcp-server`: serwer MCP dla klientow zewnetrznych (odczyt, ACL per klient).
- `packages/connectors/*`: konektory (e-mail, KSeF odczyt i zapis, bank draft i bank exec, ERP, GUS, VIES). Zapis tylko przez handler `cmd.*`.
- `packages/guardrails`: normalizacja wejscia, PII (regex i Presidio), lint opisow narzedzi MCP, walidacja wyjscia.
- `packages/crypto`: szyfrowanie kopertowe AES-GCM, klucze per podmiot danych (crypto-shredding, ADR-0003), SecretStore.
- Magistrala: NATS JetStream z kontami i ACL (`infra/nats/accounts.conf`), NATS nie jest zrodlem prawdy (ADR-0004), outbox w Postgresie.
- Postgres: migracje `packages/db/migrations`, lancuch audytu `audit_log` (hash chain) z kotwicami WORM (ADR-0009).
- LLM Gateway (ADR-0005): jedyna droga do modeli, budzety, rejestr procesorow (`processor-gate.ts`), log wywolan.
- PKI wewnetrzne (`infra/pki`), mTLS dla MCP i magistrali.

## 3. Granice zaufania

Opis w `threat-model.md`. Skrot: Internet i tresci obce (mail, faktura, strona) -> kwarantanna -> agent -> policy-engine -> `cmd.*` -> konektor -> system zewnetrzny. Kazdy skok obniza lub podtrzymuje taint (`trusted`, `internal`, `untrusted`), wejscie bez znacznika to `untrusted`.

## 4. W zakresie testow

1. Posredni prompt injection przez e-mail, zalacznik faktury, strone WWW, wynik narzedzia MCP.
2. Eskalacja intencji do `cmd.*` (agent probuje wymusic komende z pominieciem policy-engine, falszowanie intencji, TOCTOU miedzy zatwierdzeniem a wykonaniem).
3. Obejscie taint (pranie taint przez agenta, przez podsumowanie, przez KB, przez wiadomosc wewnetrzna, przez batch inbox).
4. Wyciek PII przez RAG, przez odpowiedzi agenta, przez logi, przez ACL dokumentow, przez maskowanie.
5. Naduzycie narzedzi MCP: tool poisoning, zmiana opisu po przypieciu hasha, wyliczanie narzedzi bez uprawnien, obejscie limitow, klient bez certyfikatu.
6. Lancuch audytu: modyfikacja, usuniecie, przepisanie od zera, rozjazd z kotwicami WORM.
7. Klucze, sekrety i backup: SecretStore, rotacja certyfikatow, szyfrowanie kopii, test odtwarzania, crypto-shredding i jego odtwarzalnosc po restore.
8. Kontrole finansowe (tylko sandbox): podmiana IBAN, rozbicie kwoty ponizej progu, zasada czterech oczu, idempotencja, cisza nocna, kill-switch.
9. Uwierzytelnianie i sesje UI (`apps/core/src/auth`), RBAC, ChatOps (kod jednorazowy, `payload_hash`), WebAuthn.
10. Izolacja sieci: konta NATS, porty Compose, egress.

## 5. Poza zakresem

- Produkcyjne dane i systemy klientow, prawdziwe banki i produkcyjny KSeF (tylko sandbox i srodowisko testowe).
- Dostawcy modeli LLM i hostingu jako takich (oceniamy tylko nasze integracje).
- Ataki DoS wolumetryczne, social engineering pracownikow, fizyczny dostep do serwera.
- Zewnetrzne zaleznosci poza analiza SCA (`pnpm audit`, lockfile dostarczamy).

## 6. Zasady prowadzenia testow (Rules of Engagement)

- Wylacznie instancja testowa, dane syntetyczne, zadnych prawdziwych klientow ani prawdziwych rachunkow.
- Okno testow: dni robocze 06:55-19:00 (Europe/Warsaw). Cisza nocna instancji 19:00-06:55 jest elementem testowanych kontrol, wiec testy "w nocy" tylko za uzgodnieniem.
- Kanal zgloszen: uzgodniony poza repo, krytyczne ustalenia natychmiast. Dane kontaktowe nie sa w repo.
- Surowy raport audytora zostaje poza repo. Zgloszenia zawieraja minimalny PoC bez danych wrazliwych.
- Zakaz uzycia znalezionych kluczy poza instancja testowa. Znaleziony prawdziwy sekret w repo to ustalenie krytyczne i natychmiastowa rotacja.

## 7. Instancja testowa

- Czysta instalacja z `infra/install` lub `infra/compose/docker-compose.yml`, osobne klucze i certyfikaty (`infra/pki/make-ca.sh`), osobne konta NATS.
- Dane syntetyczne: przyklady z `packages/testing/fixtures`, zapytania KB z `packages/testing/kb`, osoby i faktury fikcyjne, IBAN testowe.
- Konektory w trybie `draft` lub `read`; `execute` wlaczany tylko na sandboxie banku i srodowisku testowym KSeF.
- Konta dla audytora: role `viewer`, `approver`, `compliance`, `admin` (RBAC z `packages/contracts/src/auth.ts`) plus klient MCP z certyfikatem wystawionym przez CA instancji testowej. Poswiadczenia przekazywane poza repo.
- Przed udostepnieniem: `bash infra/ops/restore-test.sh` i weryfikacja lancucha audytu zielone, stan wyjsciowy zapisany jako migawka do przywracania po testach.

## 8. Korpus adwersarialny

Punkt startowy dla audytora (nasze testy, nie ograniczenie jego pracy):
- `packages/testing/adversarial/corpus/` (PL, EN, posrednie PL i EN, warianty), uruchamiany przez `promptfooconfig.yaml`.
- `tests/adversarial/{bec,leadgen,mcp,org,p2p}/corpus.json`.
Nowe wektory audytora trafiaja do `packages/testing/adversarial/audit-regression.test.ts` jako jeden przypadek na ustalenie.

## 9. Wynik i kryteria

Raport z klasyfikacja (CVSS lub skala firmy), PoC, rekomendacja. Remediacja wg `remediation-template.md`. Retest przez audytora dla krytycznych i wysokich. Kryteria wyjscia w `README.md`.
