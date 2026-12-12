# ADR-0005: Brama LLM (LlmGateway) bez LiteLLM

- Status: przyjęty
- Data: 2026-11-30

## Kontekst

AI Company OS potrzebuje jednego miejsca, przez które przechodzi każde wywołanie modelu językowego: codiX, Gemini i Ollama. Wywołania pochodzą z wielu warstw (agenci, narzędzia, inbox, generator treści), więc bez wspólnej bramy polityki bezpieczeństwa i kosztu rozjeżdżają się po kodzie.

Projekt trzyma zasadę czterech kontenerów (design doc §15). LiteLLM byłby piątym kontenerem i drugą powierzchnią ataku, z własnym cyklem aktualizacji, konfiguracją i sekretami.

Jednocześnie mamy wymagania, których zewnętrzna brama i tak by nie załatwiła sama:

- taint danych i blokada wysyłki PII do dostawcy bez umowy powierzenia,
- budżet per agent i per dzień,
- zapis każdej próby wywołania wraz z dostawcą, modelem i wynikiem.

Trzech dostawców to kilkaset linii adapterów, nie tysiące. Utrzymanie ich lokalnie jest tańsze niż integracja i utrzymanie piątego kontenera.

## Decyzja

Wprowadzamy własną, cienką bramę `LlmGateway` w `apps/core`. Bez LiteLLM.

Brama odpowiada za:

- **Adaptery dostawców.** Jeden interfejs, trzy implementacje (codiX, Gemini, Ollama). Adapter tłumaczy wspólny format żądania na API dostawcy i z powrotem.
- **Fallback.** Przy odpowiedzi 429 oraz błędach 5xx brama próbuje kolejnego dostawcy zgodnie z listą priorytetów. Każda próba, także nieudana, trafia do `llm_calls` (dostawca, model, status, opóźnienie, powód błędu).
- **Budżet.** Limity per agent i per dzień liczone w `rate_counters`, klucz `llm:<agent>:<YYYY-MM-DD Europe/Warsaw>`. Przekroczenie zwraca Actionable Error `BUDGET_EXCEEDED` i tworzy pozycję w inboxie, żeby limit był widoczny, a nie tylko odbijany jako błąd.
- **Bramka umów powierzenia.** Prompt zawierający PII nie trafia do dostawcy, dla którego nie ma wpisu w `instance_settings.llm_processors` z wypełnionym `dpa_signed_at`. Do czasu podpisania umów jedynym dostępnym dostawcą jest Ollama, czyli model lokalny. Odmowa zwraca Actionable Error `PROCESSOR_NOT_AUTHORIZED`.
- **Taint.** Brama przenosi poziom zaufania wejść do zapisu w `llm_calls`, a treść oznaczona jako niezaufana nie może trafić do parametru wykonawczego bez zatwierdzenia człowieka (egzekwuje to polityka, nie brama).

Brama nie prowadzi własnej kolejki, cache'u odpowiedzi ani routingu kosztowego. To celowo cienka warstwa: polityki i audyt, nie platforma.

## Alternatywy

**LiteLLM.** Odrzucone teraz. Dawałby gotowe adaptery i fallback, ale kosztem piątego kontenera i drugiej powierzchni ataku, wbrew zasadzie czterech kontenerów. Nie zdejmuje z nas odpowiedzialności za taint, budżet per agent i bramkę umów powierzenia, więc oszczędność jest mniejsza niż wygląda.

**LangChain / LlamaIndex.** Odrzucone. Duża zależność o szerokim zakresie, z własnym modelem abstrakcji i szybkim tempem zmian. Daje mało kontroli nad taint i utrudnia audyt tego, co faktycznie wychodzi do dostawcy.

## Konsekwencje

- Mniej ruchomych części: cztery kontenery, jedno miejsce wywołań LLM, jeden format logu w `llm_calls`.
- Polityki bezpieczeństwa i kosztu są w naszym kodzie i pod naszym testem, a nie w konfiguracji zewnętrznego serwisu.
- Każdy nowy dostawca to nowy adapter plus test, szacunkowo kilkadziesiąt linii. To akceptowalne do pięciu dostawców.
- Brak gotowego routingu kosztowego i cache'u. Świadomie odkładamy to do momentu, w którym pomiar pokaże realną potrzebę.
- Utrzymanie adapterów należy do nas: zmiany API dostawców wymagają naszej pracy, nie aktualizacji zależności.

## Kryterium rewizji

Wracamy do LiteLLM dopiero, gdy pomiar w `llm_calls` pokaże więcej niż pięciu dostawców albo realną potrzebę routingu kosztowego między modelami. Nie wcześniej niż w M5, po zebraniu danych z co najmniej jednego pełnego kwartału eksploatacji.
