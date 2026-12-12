# ADR-0013: Organizacja, tożsamość i kanały

- Status: zatwierdzony (zestaw reguł: D-04, 2026-12-02)
- Data: 2026-12-01

## Kontekst

Repo ai-company-os to monorepo pnpm (apps/core, apps/agent-worker, apps/web, packages/{connectors,contracts,crypto,db,guardrails,testing}). Warstwa danych opiera się na Postgresie, komunikacja wewnętrzna na NATS, a kontrola zachowania na policy-engine, kill-switchu, łańcuchu audytu, trybie draft/execute i poziomach autonomii L1-L4. Sekrety trzyma SecretStore, dane wrażliwe PII vault.

Do tej pory agenci-pracownicy nie mają spójnego rejestru tożsamości, nie ma skrzynek funkcyjnych ani abstrakcji kanałów poza mailem, a standardy biznesowe są rozproszonymi dokumentami bez wersjonowania i testów. Rodzi to ryzyko duplikacji osobowości i stylu, mylenia nadawcy AI z człowiekiem, omijania zgód i godzin kontaktu oraz niespójnego egzekwowania reguł działowych.

## Decyzja

1. Rejestr tożsamości agentów-pracowników. Tabela `agent_identities` przechowuje imię, nazwisko, stanowisko, mail, inne kontakty, profil roli, profil osobowościowy i unikalny styl komunikacji. Profile są wersjonowane, a zmiany trafiają do łańcucha audytu. Unikalność stylu sprawdzamy miarą podobieństwa między agentami z progiem konfigurowalnym. Dążymy do rozróżnialności agentów, ograniczamy ryzyko ich mylenia.
2. Zdjęcie profilowe generowane jest WYŁĄCZNIE przez API Omniusa (host konfigurowany przez `OMNIUS_BASE_URL`, np. omnius.internal:3535, endpoint `/api/jobs/vision-query` lub `/api/jobs/batch-query`), z nagłówkiem `X-Engine-Secret` z SecretStore. Wynik asynchroniczny wraca webhookiem z podpisem `X-Nexus-Signature`. Zakaz własnych skryptów Playwright do Gemini web. Każde zdjęcie ma etykietę AI (istniejący mechanizm ai-label).
3. Książka adresowa firmy obejmuje ludzi, agentów i skrzynki grupowe, z widocznością wg uprawnień. Dane kontaktowe osób fizycznych idą przez PII vault.
4. Skrzynki grupowe i funkcyjne (np. faktury@, kadry@) oraz kolejki zadań działowych z SLA, eskalacjami czasowymi i przydziałem do agenta lub człowieka, zgodnie z RACI i delegacjami.
5. Abstrakcja kanałów: interfejs `ChannelAdapter` dla kanałów wewnętrznych i zewnętrznych poza mailem (SMS, komunikatory, telefon, formularze). Każdy kanał przechodzi przez bramki zgodności (zgody, RODO, godziny kontaktu, rejestr wypisań, anty-BEC), ma limity, własny kill-switch, tryb draft/execute z domyślnym draft, audyt każdej wiadomości i jawne oznaczenie nadawcy AI. Adaptery realnych dostawców powstają dopiero po decyzji użytkownika, wcześniej fake i nagrania.
6. Katalog standardów i złotych reguł per dział (finanse, HR, sprzedaż, marketing, obsługa klienta, operacje, IT, compliance, prawny, zakupy) jako dane wersjonowane z testami i playbookami. Reguła ma id, dział, treść, severity i test. Egzekwuje ją policy-engine, a zmiana reguły po zatwierdzeniu początkowym wymaga zatwierdzenia człowieka (golden-change).
   Aktualizacja D-04 (2026-12-02): właściciel zdecydował, że zestaw początkowy (10 działów, 30 reguł, ten ADR i macierz) zatwierdza Claude Sonnet (claude-sonnet-5-5) wg ustalonych zasad zamiast prawnika. Rekord zatwierdzenia (`packages/contracts/src/golden-rules-approvals.ts`, generowany `scripts/golden-approval.mjs`) zawiera podmiot, datę, hash zestawu i hashe reguł, zakres oraz zastrzeżenie. Reguły mają `approvedBy: ai:claude-sonnet-5-5`; policy-engine honoruje je tylko przy zgodnym hashu treści (zmiana reguły bez nowego zatwierdzenia wyłącza jej egzekwowanie, a test wykrywa rozjazd). Rewizja kwartalna (następna do 2027-03-01).
7. Granice: brak oceny pracowników i analizy emocji, agent nie jest przełożonym człowieka (załącznik III AI Act). Nie obiecujemy sukcesu ani bezbłędności.
8. Rezerwacja migracji: 0060-0063 tożsamość, 0064-0066 skrzynki i kolejki, 0067-0069 kanały, 0070 standardy.

## Alternatywy odrzucone

- Agenci definiowani ad hoc w konfiguracji: brak wersjonowania, kontroli unikalności stylu i audytu.
- Własne skrypty Playwright do Gemini web: kruche, omijają kolejkę, limity kont i etykietowanie w Omniusie.
- Kanały implementowane bezpośrednio w agent-worker: brak wspólnych bramek zgodności i limitów.
- Standardy jako dokumenty wiki: brak wersjonowania, testów i egzekwowania.
- Tryb execute jako domyślny dla kanałów zewnętrznych: zbyt wysokie ryzyko na starcie.

## Konsekwencje

- Nowe tabele w migracjach 0060-0070 (packages/db), kontrakty w packages/contracts, adaptery w packages/connectors, bramki w packages/guardrails, testy w packages/testing.
- apps/core udostępnia rejestr tożsamości, książkę adresową i katalog reguł, apps/agent-worker korzysta z ChannelAdapter i kolejek, apps/web pokazuje widoki wg uprawnień.
- SecretStore przechowuje sekrety kanałów i Omniusa, PII vault dane kontaktowe, co wymaga polityk rotacji i retencji.
- Katalog reguł wymaga właściciela i okresowych przeglądów, inaczej staje się martwym dokumentem.
- Generowanie zdjęć zależy od dostępności Omniusa. Awaria nie blokuje reszty modułu (zdjęcie jest opcjonalne, tryb zastępczy to awatar neutralny z etykietą).

## Ryzyka i zastrzeżenia

- Podszywanie się pod ludzi: ograniczamy ryzyko jawnym oznaczeniem nadawcy AI i rejestrem tożsamości, bez gwarancji, że odbiorca zawsze to rozpozna.
- Nadmiar komunikacji: limity per kanał i odbiorca ograniczają szum, nie eliminują go.
- RODO, ePrivacy i prawo telekomunikacyjne dla SMS i telefonu: wymagają podstawy prawnej i obsługi sprzeciwu. Rejestr zgód i wypisań ogranicza ryzyko, zgodność pozostaje po stronie operatora.
- Dryf stylów między agentami: okresowe porównanie stylów, bez gwarancji eliminacji.
- Złote reguły nie zastępują doradztwa prawnego ani księgowego, obszary regulowane wymagają przeglądu specjalisty.

## Adaptery telefonii i SMS (D-03, 2026-12-02)

- Kod: `apps/core/src/channels/telephony/` (adaptery Asterisk ARI, FreeSWITCH HTTP/ESL, Jasmin, generyczny HTTP; trasy `/v1/channels/sip/events/:channel`, `/v1/channels/sip/click-to-call`, `/v1/channels/sms/send`, `/v1/channels/sms/callback/:channel`).
- Wysylka wylacznie przez `ChannelDispatcher` (zgody, godziny, limity, rejestr wypisan, approval, kill-switch). Domyslnie draft i tryb fake bez sieci.
- Webhooki: HMAC-SHA256 nad `timestamp.body` (naglowki `x-acos-signature`, `x-acos-timestamp`, tolerancja 300 s), limit zadan per kanal i zrodlo. Odpowiedz STOP/WYPISZ zapisuje wypisanie do rejestru.
- Tryb live wymaga `ACOS_TELEPHONY_MODE=live` i allowlisty `ACOS_TELEPHONY_ALLOWED_HOSTS` (SSRF, brak redirectow); sekrety tylko z env.
- Format API dostawcow oparty o dokumentacje, bez weryfikacji webowej (brak kwoty Gemini w dniu prac): zweryfikowac przed wlaczeniem live.
- Trasy nie sa jeszcze podpiete w `apps/core/src/index.ts` (brak produkcyjnego dispatchera i Pg draftow); migracja niepotrzebna.
